// worker-action.js — GitHub Actions (7 GB RAM) uchun PDF Tarjima va Qayta yig'ish ishchisi
const fs = require("fs");
const os = require("os");
const path = require("path");
const sharp = require("sharp");
const { MongoClient } = require("mongodb");
const { PDFDocument } = require("pdf-lib");

const BOT_TOKEN = process.env.BOT_TOKEN;
const MONGO_URI = process.env.MONGO_URI;
const TASK_TYPE = process.env.TASK_TYPE || "translate";
const CHAT_ID = process.env.CHAT_ID;
const FILE_URL = process.env.FILE_URL;
const FILE_NAME = process.env.FILE_NAME || "chapter.pdf";

if (!BOT_TOKEN || !MONGO_URI || !CHAT_ID || !FILE_URL) {
  console.error("Kerakli env o'zgaruvchilari yetishmayapti!");
  process.exit(1);
}

const API = `https://api.telegram.org/bot${BOT_TOKEN}`;

async function tgSay(text) {
  try {
    await fetch(`${API}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: CHAT_ID,
        text,
        parse_mode: "HTML"
      })
    });
  } catch (e) {
    console.error("tgSay:", e.message);
  }
}

function extractJsonArray(raw) {
  const cleaned = String(raw || "")
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();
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

async function translatePageWithProvider(api, jpegBuf) {
  const provider = String(api.provider || "custom").toLowerCase();
  const base64 = jpegBuf.toString("base64");

  const prompt =
    `You are a professional manga/manhwa translator. Extract dialogue bubbles and translate naturally into Uzbek (Latin script). ` +
    `Keep translations concise so they fit cleanly inside the bubble. ` +
    `Return ONLY a valid JSON array: [{"uzbek":"...","box_2d":[ymin,xmin,ymax,xmax]}]`;

  if (provider === "gemini") {
    const model = api.model || "gemini-3.5-flash-lite";
    const baseEndpoint = (api.endpoint || "https://generativelanguage.googleapis.com").replace(/\/+$/, "");
    const url = baseEndpoint.includes(":generateContent")
      ? `${baseEndpoint}?key=${encodeURIComponent(api.key)}`
      : `${baseEndpoint}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(api.key)}`;

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              { inline_data: { mime_type: "image/jpeg", data: base64 } }
            ]
          }
        ],
        generationConfig: { temperature: 0.15, responseMimeType: "application/json" }
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error?.message || `Gemini HTTP ${res.status}`);
    const txt = data.candidates?.[0]?.content?.parts?.[0]?.text || "[]";
    return extractJsonArray(txt);
  }

  if (provider === "openrouter" || provider === "groq") {
    const defaultUrl =
      provider === "openrouter"
        ? "https://openrouter.ai/api/v1/chat/completions"
        : "https://api.groq.com/openai/v1/chat/completions";
    const url = api.endpoint && api.endpoint.startsWith("http") ? api.endpoint : defaultUrl;
    const model =
      api.model ||
      (provider === "openrouter"
        ? "qwen/qwen2.5-vl-72b-instruct:free"
        : "meta-llama/llama-4-scout-17b-16e-instruct");

    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${api.key}`
    };
    if (provider === "openrouter") {
      headers["HTTP-Referer"] = "https://github.com/XCoderUzb/animanxwa-server";
      headers["X-Title"] = "AniManxwa Heavy Worker";
    }

    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        temperature: 0.15,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              { type: "image_url", image_url: { url: `data:image/jpeg;base64,${base64}` } }
            ]
          }
        ]
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error?.message || `${provider} HTTP ${res.status}`);
    const txt = data.choices?.[0]?.message?.content || "[]";
    return extractJsonArray(txt);
  }

  if (provider === "torii" || provider === "custom") {
    if (!api.endpoint) throw new Error("Torii/Custom API uchun Endpoint_URL kiritilmagan");
    const form = new FormData();
    form.append("image", new Blob([jpegBuf], { type: "image/jpeg" }), "page.jpg");
    form.append("target_lang", "uz");

    const res = await fetch(api.endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${api.key}`,
        "X-API-Key": api.key
      },
      body: form
    });
    const ct = res.headers.get("content-type") || "";
    if (!res.ok) {
      const errTxt = await res.text().catch(() => "");
      throw new Error(`Torii HTTP ${res.status}: ${errTxt.slice(0, 120)}`);
    }
    if (ct.includes("image/")) {
      return { translatedImageBuf: Buffer.from(await res.arrayBuffer()) };
    }
    const json = await res.json().catch(() => ({}));
    if (json.image_base64) {
      return { translatedImageBuf: Buffer.from(json.image_base64, "base64") };
    }
    return extractJsonArray(JSON.stringify(json.blocks || json.results || []));
  }

  throw new Error(`Noma'lum provayder: ${provider}`);
}

async function renderTranslatedPage(jpegBuf, blocksOrResult) {
  if (blocksOrResult && blocksOrResult.translatedImageBuf) {
    return blocksOrResult.translatedImageBuf;
  }
  if (!Array.isArray(blocksOrResult) || !blocksOrResult.length) {
    return jpegBuf;
  }

  const meta = await sharp(jpegBuf).metadata();
  const w = meta.width || 1000;
  const h = meta.height || 1400;

  const svgParts = blocksOrResult
    .filter(b => Array.isArray(b.box_2d) && b.box_2d.length === 4 && b.uzbek)
    .map(b => {
      const [ymin, xmin, ymax, xmax] = b.box_2d;
      const bx = Math.max(0, (xmin / 1000) * w);
      const by = Math.max(0, (ymin / 1000) * h);
      const bw = Math.max(20, ((xmax - xmin) / 1000) * w);
      const bh = Math.max(20, ((ymax - ymin) / 1000) * h);
      const safeText = String(b.uzbek)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .slice(0, 140);
      const fsPx = Math.max(12, Math.min(28, Math.round(bh / 3)));

      return (
        `<ellipse cx="${bx + bw / 2}" cy="${by + bh / 2}" rx="${bw / 2}" ry="${bh / 2}" fill="#ffffff"/>` +
        `<text x="${bx + bw / 2}" y="${by + bh / 2}" dominant-baseline="middle" text-anchor="middle" ` +
        `font-family="Arial, sans-serif" font-weight="bold" font-size="${fsPx}" fill="#000000">${safeText}</text>`
      );
    });

  if (!svgParts.length) return jpegBuf;

  const svg = Buffer.from(
    `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">${svgParts.join("")}</svg>`
  );

  return sharp(jpegBuf)
    .composite([{ input: svg, top: 0, left: 0 }])
    .jpeg({ quality: 85 })
    .toBuffer();
}

async function runTranslate() {
  const mongo = new MongoClient(MONGO_URI);
  await mongo.connect();
  const db = mongo.db();
  const apiCol = db.collection("tarjima_apilar");
  const settingsCol = db.collection("tarjima_sozlamalari");

  const settings = (await settingsCol.findOne({ _id: "main" })) || {};
  const apis = await apiCol.find({}).sort({ createdAt: 1 }).toArray();
  const activeApi = apis.find(a => String(a._id) === String(settings.activeApiId)) || apis[0];

  if (!activeApi) {
    await tgSay("⚠️ MongoDB'da faol tarjima API topilmadi!");
    await mongo.close();
    return;
  }

  const baseName = FILE_NAME.replace(/\.pdf$/i, "").trim();
  const outFileName = `Tr ${baseName}.pdf`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gh-tr-"));
  const inPdfPath = path.join(tmpDir, "input.pdf");
  const outPdfPath = path.join(tmpDir, outFileName);

  try {
    await tgSay(`🚀 <b>GitHub Actions (7 GB RAM)</b> ishga tushdi!\nFayl: <b>${baseName}</b>\nAPI: <code>${activeApi.name}</code>`);

    // 1. PDF ni yuklab olish
    const dlRes = await fetch(FILE_URL);
    if (!dlRes.ok) throw new Error(`Faylni yuklab bo'lmadi: HTTP ${dlRes.status}`);
    fs.writeFileSync(inPdfPath, Buffer.from(await dlRes.arrayBuffer()));

    // 2. Sahifalarga bo'lib tarjima qilish va PDF qilib qayta yig'ish
    const { pdf: pdfToImgFn } = await import("pdf-to-img");
    const outDoc = await PDFDocument.create();
    const doc = await pdfToImgFn(inPdfPath, { scale: 1.5 });
    let pageIdx = 0;

    for await (const pngBuf of doc) {
      pageIdx++;
      const jpegBuf = await sharp(pngBuf)
        .resize({ width: 1200, withoutEnlargement: true })
        .jpeg({ quality: 80 })
        .toBuffer();

      let result = [];
      try {
        result = await translatePageWithProvider(activeApi, jpegBuf);
      } catch (e) {
        console.error(`Sahifa ${pageIdx} xatosi:`, e.message);
      }

      const finalPageBuf = await renderTranslatedPage(jpegBuf, result);
      const jpgImg = await outDoc.embedJpg(finalPageBuf);
      const page = outDoc.addPage([jpgImg.width, jpgImg.height]);
      page.drawImage(jpgImg, { x: 0, y: 0, width: jpgImg.width, height: jpgImg.height });
    }

    const outBytes = await outDoc.save();
    fs.writeFileSync(outPdfPath, Buffer.from(outBytes));

    // 3. Tayyor PDF'ni Telegramga yuborish
    const form = new FormData();
    form.append("chat_id", String(CHAT_ID));
    form.append("caption", `Tayor\n${outFileName}`);
    form.append(
      "document",
      new Blob([fs.readFileSync(outPdfPath)], { type: "application/pdf" }),
      outFileName
    );

    const sendRes = await fetch(`${API}/sendDocument`, {
      method: "POST",
      body: form
    });
    if (!sendRes.ok) throw new Error(`sendDocument HTTP ${sendRes.status}`);

    await tgSay(`✅ <b>7 GB RAM</b> da yakunlandi (${pageIdx} sahifa)!`);
  } catch (err) {
    console.error("Worker xatosi:", err);
    await tgSay(`❌ GitHub Actions xatosi (${FILE_NAME}): ${err.message}`);
    process.exitCode = 1;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await mongo.close();
  }
}

(async () => {
  if (TASK_TYPE === "translate") {
    await runTranslate();
  } else {
    await tgSay(`ℹ️ Noma'lum task_type: ${TASK_TYPE}`);
  }
})();
