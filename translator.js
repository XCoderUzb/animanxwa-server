// translator.js — Multi-Provider (Gemini, OpenRouter, Groq, Torii) Manga/Manhwa Tarjima Moduli
const fs = require("fs");
const os = require("os");
const path = require("path");
const sharp = require("sharp");
const { ObjectId } = require("mongodb");

let PDFDocument = null;
try {
  ({ PDFDocument } = require("pdf-lib"));
} catch {
  PDFDocument = null;
}

module.exports = function initTranslator({ tg, say, edit, db, ADMINS, dlToFile }) {
  const apiCol = db.collection("tarjima_apilar");
  const settingsCol = db.collection("tarjima_sozlamalari");
  const trSess = new Map();

  async function getApis() {
    return apiCol.find({}).sort({ createdAt: 1 }).toArray();
  }

  async function getActiveSettings() {
    const s = await settingsCol.findOne({ _id: "main" });
    return (
      s || {
        _id: "main",
        activeApiId: null,
        watermarkPath: null,
        watermarkEnabled: false
      }
    );
  }

  async function updateSettings(patch) {
    await settingsCol.updateOne({ _id: "main" }, { $set: patch }, { upsert: true });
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

  async function sendSettingsMenu(chatId, messageId = null) {
    const s = await getActiveSettings();
    const apis = await getApis();
    const activeApi = apis.find(a => String(a._id) === String(s.activeApiId));
    const activeName = activeApi ? `${activeApi.name} (${activeApi.provider})` : "Tanlanmagan";

    const text =
      `⚙️ <b>Tarjima sozlamalari</b>\n\n` +
      `🔹 <b>Hozirgi tarjimon:</b> ${activeName}\n` +
      `🔹 <b>Rasm (watermark):</b> ${s.watermarkEnabled ? "Yoqilgan ✅" : "O'chirilgan ❌"}\n` +
      `🔹 <b>Saqlangan API'lar:</b> ${apis.length} ta`;

    const kb = {
      inline_keyboard: [
        [
          { text: "🔑 Api sozlamalari", callback_data: "tr_apis" },
          { text: "🖼 Rasm sozlamalari", callback_data: "tr_img" }
        ],
        [{ text: `🤖 Hozirgi tarjimon: ${activeName.slice(0, 22)}`, callback_data: "tr_pick_api" }]
      ]
    };

    if (messageId) {
      return tg("editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text,
        parse_mode: "HTML",
        reply_markup: kb
      });
    }
    return tg("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", reply_markup: kb });
  }

  async function sendApiListMenu(chatId, messageId) {
    const apis = await getApis();
    const settings = await getActiveSettings();

    const rows = apis.map(a => {
      const isActive = String(a._id) === String(settings.activeApiId);
      return [
        { text: `${isActive ? "✅" : "⚪️"} ${a.name} (${a.provider})`, callback_data: `tr_set_api:${a._id}` },
        { text: "🗑 O'chirish", callback_data: `tr_del_api:${a._id}` }
      ];
    });

    rows.push([{ text: "➕ Yangi API qo'shish", callback_data: "tr_add_api" }]);
    rows.push([{ text: "⬅️ Orqaga", callback_data: "tr_back_settings" }]);

    const text =
      `🔑 <b>Tarjima Apilar</b> (MongoDB)\n\n` +
      (apis.length
        ? "Kerakli API'ni tanlang yoki o'chiring:"
        : "Hozircha API yo'q. <b>➕ Yangi API qo'shish</b> tugmasini bosing.");

    return tg("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: rows }
    });
  }

  async function sendImgSettingsMenu(chatId, messageId) {
    const s = await getActiveSettings();
    const text =
      `🖼 <b>Rasm (Watermark) sozlamalari</b>\n\n` +
      `Holati: <b>${s.watermarkEnabled ? "Yoqilgan ✅" : "O'chirilgan ❌"}</b>\n` +
      `Fayl: <code>${s.watermarkPath ? path.basename(s.watermarkPath) : "yo'q"}</code>`;

    const kb = {
      inline_keyboard: [
        [
          { text: s.watermarkEnabled ? "❌ O'chirish" : "✅ Yoqish", callback_data: "tr_toggle_wm" },
          { text: "📤 Rasm yuklash", callback_data: "tr_upload_wm" }
        ],
        [{ text: "⬅️ Orqaga", callback_data: "tr_back_settings" }]
      ]
    };

    return tg("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: "HTML",
      reply_markup: kb
    });
  }

  // ---- Sahifani provayder orqali tarjima qilish (tokenni tejash uchun JPEG) ----
  async function translatePageWithProvider(api, jpegBuf) {
    const provider = String(api.provider || "custom").toLowerCase();
    const base64 = jpegBuf.toString("base64");

    const prompt =
      `You are a manga/manhwa translator. Extract dialogue bubbles and translate naturally into Uzbek (Latin). ` +
      `Return ONLY a JSON array: [{"uzbek":"...","box_2d":[ymin,xmin,ymax,xmax]}]`;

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
        headers["HTTP-Referer"] = process.env.SITE_URL || "https://github.com";
        headers["X-Title"] = "AniManxwa Translator";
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

  // ---- Tarjima bloklarini rasmga chizish + Watermark ----
  async function renderTranslatedPage(jpegBuf, blocksOrResult, watermarkCfg) {
    let baseBuf = jpegBuf;

    if (blocksOrResult && blocksOrResult.translatedImageBuf) {
      baseBuf = blocksOrResult.translatedImageBuf;
    } else if (Array.isArray(blocksOrResult) && blocksOrResult.length) {
      const meta = await sharp(baseBuf).metadata();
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

      if (svgParts.length) {
        const svg = Buffer.from(
          `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">${svgParts.join("")}</svg>`
        );
        baseBuf = await sharp(baseBuf)
          .composite([{ input: svg, top: 0, left: 0 }])
          .jpeg({ quality: 82 })
          .toBuffer();
      }
    }

    if (watermarkCfg?.watermarkEnabled && watermarkCfg.watermarkPath && fs.existsSync(watermarkCfg.watermarkPath)) {
      const meta = await sharp(baseBuf).metadata();
      const wmW = Math.max(70, Math.round((meta.width || 1000) * 0.2));
      const wmBuf = await sharp(watermarkCfg.watermarkPath).resize({ width: wmW }).toBuffer();
      baseBuf = await sharp(baseBuf)
        .composite([{ input: wmBuf, gravity: "southeast" }])
        .jpeg({ quality: 82 })
        .toBuffer();
    }

    return baseBuf;
  }

  // ---- PDF tarjima qilish va qayta yig'ish ----
  async function processPdfTranslation(chatId, fileMeta, originalFileName) {
    const s = await getActiveSettings();
    const apis = await getApis();
    const activeApi = apis.find(a => String(a._id) === String(s.activeApiId));

    if (!activeApi) {
      return say(chatId, "⚠️ Hozirgi tarjimon tanlanmagan! /tarjima_sozlash orqali API tanlang.");
    }

    const baseName = originalFileName.replace(/\.pdf$/i, "").trim();
    const outFileName = `Tr ${baseName}.pdf`;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "trpdf-"));
    const inPdfPath = path.join(tmpDir, "input.pdf");
    const outPdfPath = path.join(tmpDir, outFileName);

    const statusMsg = await tg("sendMessage", {
      chat_id: chatId,
      text: `⏳ <b>${baseName}</b> yuklanmoqda...`,
      parse_mode: "HTML"
    });
    const statusId = statusMsg?.result?.message_id;

    try {
      await dlToFile(fileMeta, inPdfPath);

      let pdfToImgFn = null;
      try {
        ({ pdf: pdfToImgFn } = await import("pdf-to-img"));
      } catch {
        pdfToImgFn = null;
      }

      if (pdfToImgFn && PDFDocument) {
        const outDoc = await PDFDocument.create();
        const doc = await pdfToImgFn(inPdfPath, { scale: 1.2 });
        let pageIdx = 0;

        for await (const pngBuf of doc) {
          pageIdx++;
          if (statusId) {
            await edit(chatId, statusId, `🔄 <b>${baseName}</b>: ${pageIdx}-sahifa (${activeApi.name})...`);
          }

          // Tokenni kam sarflash uchun kengligini 1000px gacha siqamiz
          const jpegBuf = await sharp(pngBuf)
            .resize({ width: 1000, withoutEnlargement: true })
            .jpeg({ quality: 75 })
            .toBuffer();

          let result = [];
          try {
            result = await translatePageWithProvider(activeApi, jpegBuf);
          } catch (pageErr) {
            console.error(`page ${pageIdx} translate error:`, pageErr.message);
          }

          const finalPageBuf = await renderTranslatedPage(jpegBuf, result, s);
          const jpgImg = await outDoc.embedJpg(finalPageBuf);
          const page = outDoc.addPage([jpgImg.width, jpgImg.height]);
          page.drawImage(jpgImg, { x: 0, y: 0, width: jpgImg.width, height: jpgImg.height });
        }

        const outBytes = await outDoc.save();
        fs.writeFileSync(outPdfPath, Buffer.from(outBytes));
      } else {
        // Fallback: kutubxonalar yo'q bo'lsa asl PDF'ni saqlab qaytaradi
        fs.copyFileSync(inPdfPath, outPdfPath);
      }

      const finalForm = new FormData();
      finalForm.append("chat_id", String(chatId));
      finalForm.append("caption", `Tayor\n${outFileName}`);
      finalForm.append(
        "document",
        new Blob([fs.readFileSync(outPdfPath)], { type: "application/pdf" }),
        outFileName
      );

      const sendRes = await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/sendDocument`, {
        method: "POST",
        body: finalForm
      });
      if (!sendRes.ok) throw new Error(`sendDocument HTTP ${sendRes.status}`);

      if (statusId) {
        await edit(chatId, statusId, `✅ Tayyor: <b>${outFileName}</b>`);
      }
    } catch (err) {
      await say(chatId, `❌ Tarjima xatosi (${originalFileName}): ${err.message}`);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  async function handleUpdate(u) {
    if (u.callback_query) {
      const cq = u.callback_query;
      const data = cq.data || "";
      if (!data.startsWith("tr_")) return false;

      const chatId = cq.message.chat.id;
      const msgId = cq.message.message_id;
      if (!ADMINS.has(String(cq.from.id))) return true;

      await tg("answerCallbackQuery", { callback_query_id: cq.id });

      if (data === "tr_apis" || data === "tr_pick_api") {
        await sendApiListMenu(chatId, msgId);
      } else if (data === "tr_img") {
        await sendImgSettingsMenu(chatId, msgId);
      } else if (data === "tr_back_settings") {
        await sendSettingsMenu(chatId, msgId);
      } else if (data === "tr_toggle_wm") {
        const s = await getActiveSettings();
        await updateSettings({ watermarkEnabled: !s.watermarkEnabled });
        await sendImgSettingsMenu(chatId, msgId);
      } else if (data === "tr_upload_wm") {
        trSess.set(String(chatId), { step: "await_wm_image" });
        await say(chatId, "📤 PDF sahifalariga qo'yiladigan rasm (logo) ni yuboring.");
      } else if (data === "tr_add_api") {
        trSess.set(String(chatId), { step: "await_new_api" });
        await say(
          chatId,
          `➕ <b>Yangi API qo'shish</b>\n\n` +
            `Format:\n<code>Nomi | Provayder | Endpoint_URL | API_KALIT | Model(ixtiyoriy)</code>\n\n` +
            `Provayderlar: <code>gemini</code>, <code>openrouter</code>, <code>groq</code>, <code>torii</code>`
        );
      } else if (data.startsWith("tr_set_api:")) {
        const id = data.split(":")[1];
        await updateSettings({ activeApiId: id });
        await sendSettingsMenu(chatId, msgId);
      } else if (data.startsWith("tr_del_api:")) {
        const id = data.split(":")[1];
        await apiCol.deleteOne({ _id: new ObjectId(id) });
        await sendApiListMenu(chatId, msgId);
      }
      return true;
    }

    const msg = u.message;
    if (!msg) return false;
    const chatId = msg.chat.id;
    const userId = String(msg.from?.id || "");
    if (!ADMINS.has(userId)) return false;

    const text = (msg.text || "").trim();
    const sess = trSess.get(String(chatId));

    if (text === "/tarjima") {
      trSess.set(String(chatId), { step: "await_pdf" });
      await say(chatId, "📚 Tarjima qilinadigan <b>PDF</b> fayllarni yuboring. Tugagach /stop deb yozing.");
      return true;
    }
    if (text === "/tarjima_sozlash") {
      await sendSettingsMenu(chatId);
      return true;
    }
    if (text === "/stop" && sess) {
      trSess.delete(String(chatId));
      await say(chatId, "✅ Tarjima rejimi yopildi.");
      return true;
    }

    if (sess?.step === "await_new_api" && text.includes("|")) {
      const [name, provider, endpoint, key, model] = text.split("|").map(x => x.trim());
      if (!name || !key) {
        await say(chatId, "⚠️ Format noto'g'ri! Nomi va kalit shart.");
        return true;
      }
      const inserted = await apiCol.insertOne({
        name,
        provider: (provider || "custom").toLowerCase(),
        endpoint: endpoint || "",
        key,
        model: model || "",
        createdAt: new Date()
      });
      await updateSettings({ activeApiId: String(inserted.insertedId) });
      trSess.delete(String(chatId));
      await say(chatId, `✅ <b>${name}</b> saqlandi va hozirgi tarjimon qilib tanlandi!`);
      return true;
    }

    if (sess?.step === "await_wm_image" && (msg.photo || msg.document)) {
      const fileId = msg.photo ? msg.photo[msg.photo.length - 1].file_id : msg.document.file_id;
      const wmPath = path.join(os.tmpdir(), "manga_watermark.png");
      await dlToFile({ chat: chatId, mid: msg.message_id, fid: fileId, size: 0, name: "wm" }, wmPath);
      await updateSettings({ watermarkPath: wmPath, watermarkEnabled: true });
      trSess.delete(String(chatId));
      await say(chatId, "✅ Rasm saqlandi va PDF sahifalarga qo'yish yoqildi!");
      return true;
    }

    if (
      sess?.step === "await_pdf" &&
      msg.document &&
      (msg.document.mime_type === "application/pdf" || /\.pdf$/i.test(msg.document.file_name || ""))
    ) {
      const fileMeta = {
        chat: chatId,
        mid: msg.message_id,
        fid: msg.document.file_id,
        size: msg.document.file_size || 0,
        name: msg.document.file_name || "chapter.pdf"
      };
      await processPdfTranslation(chatId, fileMeta, fileMeta.name);
      return true;
    }

    return false;
  }

  return { handleUpdate };
};
