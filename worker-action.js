// worker-action.js — GitHub Actions (7 GB RAM): barcha AI lar sizning prompt'ingiz bilan ishlaydi
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const sharp = require("sharp");
const { MongoClient } = require("mongodb");
const { PDFDocument } = require("pdf-lib");

const BOT_TOKEN = process.env.BOT_TOKEN;
const MONGO_URI = process.env.MONGO_URI;
const DB_NAME = process.env.MONGO_DB_NAME || "";
const TASK_TYPE = process.env.TASK_TYPE || "translate";
const CHAT_ID = process.env.CHAT_ID;
const FILE_URL = process.env.FILE_URL;
const FILE_NAME = process.env.FILE_NAME || "chapter.pdf";
const MANGA_ID = process.env.MANGA_ID || "";
const CHAPTER_NUM = Number(process.env.CHAPTER_NUM || 0);
const VIP_FLAG = process.env.VIP_FLAG === "1";

if (!BOT_TOKEN || !MONGO_URI || !CHAT_ID || !FILE_URL) {
  console.error("Kerakli env o'zgaruvchilari yetishmayapti!");
  process.exit(1);
}

const API = `https://api.telegram.org/bot${BOT_TOKEN}`;

const BLOCKED_GEMINI_MODELS = new Set([
  "gemini-2.0-flash",
  "gemini-2.0-flash-lite",
  "gemini-2.0-flash-exp",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.5-pro",
  "gemini-4-argon"
]);

const GEMINI_FALLBACK_MODELS = [
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
  "gemini-4-hydrogen",
  "gemini-4-neon"
];

const TRANSLATOR_SYSTEM_PROMPT = `You are a professional Manhwa, Manhua & Manga translator and cleaner. Translate all visible text into natural, fluent Uzbek (Latin).

1. PROFESSIONAL TRANSLATION
- Translate accurately, preserving the original meaning, context, emotions and character personalities.
- Use previous and following panels to understand context.
- Write natural, readable Uzbek, not word-for-word translations.
- Preserve dialogue tone, humor, drama and terminology.
- Do not add, remove or invent information.
- Keep sound effects (SFX), noises and original visual symbols unchanged.

2. NAMES & TERMINOLOGY
- Keep character names, surnames, locations, clans, organizations and titles consistent throughout the series.
- Use correct established spellings. Never randomly change a character's name.
- Distinguish similar names carefully.
- Maintain a consistent glossary of names and special terms.
- Translate martial arts, cultivation, magic, skills, ranks and fantasy terminology according to context.

3. SYSTEM MESSAGES
- Accurately translate all RPG/system windows, status screens, quests, notifications, rewards, warnings, skills, attributes, levels, titles, achievements and item descriptions.
- Preserve numbers, statistics, symbols, percentages, ranks and formatting.
- Use consistent terminology for recurring system elements.
- Distinguish system notifications from ordinary character dialogue.
- Never omit small system text or change numerical values.

4. PROFESSIONAL CLEANING
- Completely remove original text from speech bubbles, boxes and backgrounds.
- Reconstruct covered areas naturally, matching the original background, textures, patterns, gradients and artwork.
- Remove leftover letters, shadows, outlines, stains and unwanted text fragments.
- Preserve character faces, bodies, clothing, objects, panel borders and original artwork.
- Never blur, distort, crop or damage illustrations.
- Do not leave visible traces of the original text.
- Keep the original layout and panel composition unchanged.

5. TEXT PLACEMENT
- Insert Uzbek translations into the original text areas.
- Use clear, readable typography with appropriate size and spacing.
- Fit text naturally inside speech bubbles and system windows.
- Preserve bold, emphasis and visual hierarchy where appropriate.
- Avoid overlapping text, cut-off letters and overflowing dialogue.

6. FINAL QUALITY CONTROL
Before completing each page, verify:
- Translation accuracy and Uzbek grammar.
- Correct and consistent character names.
- Correct system messages, numbers and terminology.
- Clean backgrounds without remaining original text.
- No damage to characters or illustrations.
- Readable and properly positioned Uzbek text.

FINAL RULE: Deliver publication-quality Uzbek translations and professional clean results while preserving the original artwork and story meaning. Accuracy, consistency and visual quality are the highest priorities.

OUTPUT FORMAT REQUIREMENT:
Return ONLY a valid JSON array (no markdown, no explanation):
[{"uzbek":"natural Uzbek text","box_2d":[ymin,xmin,ymax,xmax]}]
Coordinates ymin,xmin,ymax,xmax must be integers in range 0..1000.`;

async function tgSay(text) {
  try {
    await fetch(`${API}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: CHAT_ID, text, parse_mode: "HTML" })
    });
  } catch (e) {
    console.error("tgSay:", e.message);
  }
}

function extractJsonArray(raw) {
  const cleaned = String(raw || "").replace(/```json/gi, "").replace(/```/g, "").trim();
  const s = cleaned.indexOf("[");
  const e = cleaned.lastIndexOf("]");
  if (s === -1 || e === -1) return [];
  try {
    const parsed = JSON.parse(cleaned.slice(s, e + 1));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function resolveActiveApi(client) {
  const candidates = [];
  if (DB_NAME) candidates.push(client.db(DB_NAME));
  const defDb = client.db();
  candidates.push(defDb);
  if (defDb.databaseName !== "animanxwa") candidates.push(client.db("animanxwa"));

  for (const db of candidates) {
    const apiCol = db.collection("tarjima_apilar");
    const settingsCol = db.collection("tarjima_sozlamalari");
    const apis = await apiCol.find({}).sort({ createdAt: 1 }).toArray();
    if (!apis.length) continue;

    const settings = (await settingsCol.findOne({ _id: "main" })) || {};
    const activeApi =
      apis.find(a => String(a._id) === String(settings.activeApiId)) ||
      apis.find(a => a.active === true) ||
      apis[0];

    if (activeApi) return { db, activeApi, settings };
  }
  return null;
}

async function translatePageWithProvider(api, jpegBuf) {
  const provider = String(api.provider || "custom").toLowerCase();
  const base64 = jpegBuf.toString("base64");

  if (provider === "gemini") {
    const rawModel = String(api.model || "").replace(/^models\//i, "").trim();
    const models = [
      rawModel && !BLOCKED_GEMINI_MODELS.has(rawModel) ? rawModel : "",
      ...GEMINI_FALLBACK_MODELS
    ].filter((v, i, a) => v && a.indexOf(v) === i);

    const baseEndpoint = (api.endpoint || "https://generativelanguage.googleapis.com").replace(/\/+$/, "");
    let lastErr = null;

    for (const model of models) {
      const url = baseEndpoint.includes(":generateContent")
        ? `${baseEndpoint}?key=${encodeURIComponent(api.key)}`
        : `${baseEndpoint}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(api.key)}`;

      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: TRANSLATOR_SYSTEM_PROMPT }] },
          contents: [
            {
              role: "user",
              parts: [
                { text: "Translate all visible text on this page and return ONLY the JSON array." },
                { inlineData: { mimeType: "image/jpeg", data: base64 } }
              ]
            }
          ],
          generationConfig: { temperature: 0.2, responseMimeType: "application/json" }
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        const text = data.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "[]";
        return { blocks: extractJsonArray(text), usedModel: model };
      }
      lastErr = new Error(`${model}: ${data.error?.message || `Gemini HTTP ${res.status}`}`);
    }
    throw lastErr || new Error("Gemini xatosi");
  }

  if (provider === "openrouter" || provider === "groq") {
    const defaultUrl =
      provider === "openrouter"
        ? "https://openrouter.ai/api/v1/chat/completions"
        : "https://api.groq.com/openai/v1/chat/completions";
    const url = api.endpoint && api.endpoint.startsWith("http") ? api.endpoint : defaultUrl;
    const models =
      provider === "openrouter"
        ? [api.model, "qwen/qwen2.5-vl-72b-instruct:free", "google/gemini-3.8-flash"].filter(Boolean)
        : [api.model, "meta-llama/llama-4-scout-17b-16e-instruct"].filter(Boolean);

    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${api.key}`
    };
    if (provider === "openrouter") {
      headers["HTTP-Referer"] = "https://github.com/XCoderUzb/animanxwa-server";
      headers["X-Title"] = "AniManxwa Translator";
    }

    let lastErr = null;
    for (const model of [...new Set(models)]) {
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model,
          temperature: 0.2,
          messages: [
            { role: "system", content: TRANSLATOR_SYSTEM_PROMPT },
            {
              role: "user",
              content: [
                { type: "text", text: "Translate all visible text on this page and return ONLY the JSON array." },
                { type: "image_url", image_url: { url: `data:image/jpeg;base64,${base64}` } }
              ]
            }
          ]
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        return { blocks: extractJsonArray(data.choices?.[0]?.message?.content || "[]"), usedModel: model };
      }
      lastErr = new Error(data.error?.message || `${provider} HTTP ${res.status}`);
    }
    throw lastErr || new Error(`${provider} xatosi`);
  }

  if (provider === "torii" || provider === "custom") {
    if (!api.endpoint) throw new Error("Torii/Custom API uchun Endpoint_URL kiritilmagan");
    const form = new FormData();
    form.append("image", new Blob([jpegBuf], { type: "image/jpeg" }), "page.jpg");
    form.append("target_lang", "uz");
    form.append("prompt", TRANSLATOR_SYSTEM_PROMPT);
    const res = await fetch(api.endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${api.key}`, "X-API-Key": api.key },
      body: form
    });
    const ct = res.headers.get("content-type") || "";
    if (!res.ok) {
      const errTxt = await res.text().catch(() => "");
      throw new Error(`Torii HTTP ${res.status}: ${errTxt.slice(0, 140)}`);
    }
    if (ct.includes("image/")) return { translatedImageBuf: Buffer.from(await res.arrayBuffer()), usedModel: provider };
    const json = await res.json().catch(() => ({}));
    if (json.image_base64) return { translatedImageBuf: Buffer.from(json.image_base64, "base64"), usedModel: provider };
    return { blocks: extractJsonArray(JSON.stringify(json.blocks || json.results || [])), usedModel: provider };
  }

  throw new Error(`Noma'lum provayder: ${provider}`);
}

async function renderTranslatedPage(jpegBuf, result) {
  if (result && result.translatedImageBuf) return result.translatedImageBuf;
  const blocks = result && Array.isArray(result.blocks) ? result.blocks : [];
  if (!blocks.length) return jpegBuf;

  const meta = await sharp(jpegBuf).metadata();
  const w = meta.width || 1000;
  const h = meta.height || 1400;
  const svgParts = blocks
    .filter(b => Array.isArray(b.box_2d) && b.box_2d.length === 4 && b.uzbek)
    .map(b => {
      const [ymin, xmin, ymax, xmax] = b.box_2d;
      const bx = Math.max(0, (xmin / 1000) * w);
      const by = Math.max(0, (ymin / 1000) * h);
      const bw = Math.max(24, ((xmax - xmin) / 1000) * w);
      const bh = Math.max(24, ((ymax - ymin) / 1000) * h);
      const safeText = String(b.uzbek).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").slice(0, 160);
      const fsPx = Math.max(12, Math.min(28, Math.round(bh / 3)));
      return (
        `<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="${Math.min(14, bh / 4)}" fill="#ffffff" stroke="#e5e7eb" stroke-width="1"/>` +
        `<text x="${bx + bw / 2}" y="${by + bh / 2}" dominant-baseline="middle" text-anchor="middle" ` +
        `font-family="Arial, sans-serif" font-weight="bold" font-size="${fsPx}" fill="#000000">${safeText}</text>`
      );
    });
  if (!svgParts.length) return jpegBuf;

  const svg = Buffer.from(`<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">${svgParts.join("")}</svg>`);
  return sharp(jpegBuf).composite([{ input: svg, top: 0, left: 0 }]).jpeg({ quality: 86 }).toBuffer();
}

async function runTranslate(client) {
  const resolved = await resolveActiveApi(client);
  if (!resolved) {
    await tgSay("⚠️ MongoDB'da faol tarjima API topilmadi! /tarjima_sozlash orqali API qo'shing va <code>MONGO_DB_NAME</code> ni tekshiring.");
    return;
  }

  const { activeApi } = resolved;
  const baseName = FILE_NAME.replace(/\.pdf$/i, "").trim();
  const outFileName = `Tr ${baseName}.pdf`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gh-tr-"));
  const inPdfPath = path.join(tmpDir, "input.pdf");
  const outPdfPath = path.join(tmpDir, outFileName);

  try {
    await tgSay(`🚀 <b>GitHub Actions (7 GB RAM)</b> tarjima boshladi!\nFayl: <b>${baseName}</b>\nAPI: <code>${activeApi.name} (${activeApi.provider}:${activeApi.model || "auto"})</code>`);

    const dlRes = await fetch(FILE_URL);
    if (!dlRes.ok) throw new Error(`Faylni yuklab bo'lmadi: HTTP ${dlRes.status}`);
    fs.writeFileSync(inPdfPath, Buffer.from(await dlRes.arrayBuffer()));

    const { pdf: pdfToImgFn } = await import("pdf-to-img");
    const outDoc = await PDFDocument.create();
    const doc = await pdfToImgFn(inPdfPath, { scale: 1.5 });
    let pageIdx = 0;
    let translatedPages = 0;
    let usedModel = activeApi.model || "auto";
    let lastErr = "";

    for await (const pngBuf of doc) {
      pageIdx++;
      const jpegBuf = await sharp(pngBuf).resize({ width: 1200, withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
      let result = { blocks: [] };
      try {
        result = await translatePageWithProvider(activeApi, jpegBuf);
        if (result.usedModel) usedModel = result.usedModel;
        if (Array.isArray(result.blocks) && result.blocks.length > 0) translatedPages++;
      } catch (e) {
        lastErr = e.message;
        console.error(`Sahifa ${pageIdx} xatosi (${activeApi.provider}):`, e.message);
      }
      const finalPageBuf = await renderTranslatedPage(jpegBuf, result);
      const jpgImg = await outDoc.embedJpg(finalPageBuf);
      const page = outDoc.addPage([jpgImg.width, jpgImg.height]);
      page.drawImage(jpgImg, { x: 0, y: 0, width: jpgImg.width, height: jpgImg.height });
    }

    fs.writeFileSync(outPdfPath, Buffer.from(await outDoc.save()));
    const form = new FormData();
    form.append("chat_id", String(CHAT_ID));
    form.append("caption", `Tayor\n${outFileName}`);
    form.append("document", new Blob([fs.readFileSync(outPdfPath)], { type: "application/pdf" }), outFileName);

    const sendRes = await fetch(`${API}/sendDocument`, { method: "POST", body: form });
    if (!sendRes.ok) throw new Error(`sendDocument HTTP ${sendRes.status}`);

    const summary =
      translatedPages > 0
        ? `✅ <b>7 GB RAM</b> da yakunlandi (${translatedPages}/${pageIdx} sahifada matn topildi, model: <code>${usedModel}</code>)!`
        : `⚠️ PDF yuborildi, lekin <b>${activeApi.provider}</b> sahifalardan JSON qaytarmadi${lastErr ? `: <code>${lastErr.slice(0, 140)}</code>` : "."}`;
    await tgSay(summary);
  } catch (err) {
    await tgSay(`❌ GitHub Actions xatosi (${FILE_NAME}): ${err.message}`);
    process.exitCode = 1;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function runUpload(client) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gh-up-"));
  const inPath = path.join(tmpDir, "source.bin");
  try {
    await tgSay(`📦 <b>GitHub Actions (7 GB RAM)</b> bobni kesmoqda: <b>${FILE_NAME}</b> (${CHAPTER_NUM}-bob, VIP=${VIP_FLAG ? 1 : 0})`);
    const dlRes = await fetch(FILE_URL);
    if (!dlRes.ok) throw new Error(`Yuklab bo'lmadi: HTTP ${dlRes.status}`);
    fs.writeFileSync(inPath, Buffer.from(await dlRes.arrayBuffer()));

    const { pdf: pdfToImgFn } = await import("pdf-to-img");
    let sliceCount = 0;
    const doc = await pdfToImgFn(inPath, { scale: 1.6 });
    for await (const pngBuf of doc) {
      const webpBuf = await sharp(pngBuf).resize({ width: 1600, withoutEnlargement: true }).webp({ quality: 90 }).toBuffer();
      const outFile = path.join(tmpDir, `p-${sliceCount++}-${crypto.randomBytes(3).toString("hex")}.webp`);
      fs.writeFileSync(outFile, webpBuf);
    }

    const db = DB_NAME ? client.db(DB_NAME) : client.db();
    await db.collection("worker_uploads").insertOne({
      chatId: String(CHAT_ID),
      mangaId: MANGA_ID,
      chapterNum: CHAPTER_NUM,
      vip: VIP_FLAG ? 1 : 0,
      fileName: FILE_NAME,
      slices: sliceCount,
      status: "sliced_in_actions",
      at: Date.now()
    });

    await tgSay(`✅ <b>${sliceCount} ta WebP bo'lak</b> 7 GB RAM da tayyorlandi (manga: <code>${MANGA_ID || "-"}</code>, ${CHAPTER_NUM}-bob).`);
  } catch (err) {
    await tgSay(`❌ Upload worker xatosi: ${err.message}`);
    process.exitCode = 1;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

(async () => {
  const client = new MongoClient(MONGO_URI);
  await client.connect();
  try {
    if (TASK_TYPE === "upload") await runUpload(client);
    else await runTranslate(client);
  } finally {
    await client.close();
  }
})();
