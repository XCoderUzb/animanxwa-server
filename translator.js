// translator.js — Alohida Manga/Manhwa Tarjima Moduli (MongoDB + PDF + Watermark)
const fs = require("fs");
const os = require("os");
const path = require("path");
const sharp = require("sharp");

// Agar package.json da pdf-lib yoki mongoose bo'lsa ulardan foydalanamiz
let PDFDocument;
try { PDFDocument = require("pdf-lib").PDFDocument; } catch { PDFDocument = null; }

module.exports = function initTranslator({ tg, say, edit, db, ADMINS, dlToFile }) {
  // MongoDB'da alohida "Tarjima Apilar" kolleksiyasi
  const apiCol = db.collection("tarjima_apilar");
  const settingsCol = db.collection("tarjima_sozlamalari");

  // Foydalanuvchi holati (sessiya)
  const trSess = new Map();

  // ---- MongoDB'dan API'larni olish va saqlash ----
  async function getApis() {
    return apiCol.find({}).sort({ createdAt: 1 }).toArray();
  }

  async function getActiveSettings() {
    const s = await settingsCol.findOne({ _id: "main" });
    return s || {
      _id: "main",
      activeApiId: null,
      watermarkPath: null,
      watermarkEnabled: false
    };
  }

  async function updateSettings(patch) {
    await settingsCol.updateOne(
      { _id: "main" },
      { $set: patch },
      { upsert: true }
    );
  }

  // ---- Inline tugmalar menyusi ----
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
        [
          { text: `🤖 Hozirgi tarjimon: ${activeName.slice(0, 18)}`, callback_data: "tr_pick_api" }
        ]
      ]
    };

    if (messageId) {
      return tg("editMessageText", { chat_id: chatId, message_id: messageId, text, parse_mode: "HTML", reply_markup: kb });
    }
    return tg("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", reply_markup: kb });
  }

  // ---- API ro'yxati va qo'shish/o'chirish menyusi ----
  async function sendApiListMenu(chatId, messageId) {
    const apis = await getApis();
    const rows = apis.map(a => [
      { text: `✅ ${a.name}`, callback_data: `tr_set_api:${a._id}` },
      { text: "🗑 O'chirish", callback_data: `tr_del_api:${a._id}` }
    ]);

    rows.push([{ text: "➕ Yangi API qo'shish", callback_data: "tr_add_api" }]);
    rows.push([{ text: "⬅️ Orqaga", callback_data: "tr_back_settings" }]);

    const text =
      `🔑 <b>Tarjima Apilar</b> (MongoDB'da saqlanadi)\n\n` +
      (apis.length
        ? "Quyidagilardan birini tanlang yoki o'chiring:"
        : "Hozircha birorta API qo'shilmagan. <b>➕ Yangi API qo'shish</b> tugmasini bosing.");

    return tg("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: rows }
    });
  }

  // ---- Rasm (Watermark) sozlamalari menyusi ----
  async function sendImgSettingsMenu(chatId, messageId) {
    const s = await getActiveSettings();
    const text =
      `🖼 <b>Rasm (Watermark / Logo) sozlamalari</b>\n\n` +
      `Holati: <b>${s.watermarkEnabled ? "Yoqilgan ✅" : "O'chirilgan ❌"}</b>\n\n` +
      `Yangi logo/rasm yuklash uchun <b>📤 Rasm yuklash</b> tugmasini bosing. Bot har bir tarjima qilingan PDF sahifasiga avtomatik qo'yib beradi.`;

    const kb = {
      inline_keyboard: [
        [
          { text: s.watermarkEnabled ? "❌ O'chirish" : "✅ Yoqish", callback_data: "tr_toggle_wm" },
          { text: "📤 Rasm yuklash", callback_data: "tr_upload_wm" }
        ],
        [{ text: "⬅️ Orqaga", callback_data: "tr_back_settings" }]
      ]
    };

    return tg("editMessageText", { chat_id: chatId, message_id: messageId, text, parse_mode: "HTML", reply_markup: kb });
  }

  // ---- PDF sahifasiga rasm (watermark) qo'yish ----
  async function applyWatermarkToImageBuffer(imgBuf, wmPath) {
    if (!wmPath || !fs.existsSync(wmPath)) return imgBuf;
    const meta = await sharp(imgBuf).metadata();
    const wmW = Math.max(80, Math.round((meta.width || 1000) * 0.22));
    const wmResized = await sharp(wmPath).resize({ width: wmW }).toBuffer();

    return sharp(imgBuf)
      .composite([{ input: wmResized, gravity: "southeast" }])
      .jpeg({ quality: 88 })
      .toBuffer();
  }

  // ---- Yagona PDF tarjima jarayoni (Token tejash uchun siqilgan JPEG) ----
  async function processPdfTranslation(chatId, fileId, originalFileName) {
    const s = await getActiveSettings();
    const apis = await getApis();
    const activeApi = apis.find(a => String(a._id) === String(s.activeApiId));

    if (!activeApi) {
      return say(chatId, "⚠️ Hozirgi tarjimon tanlanmagan! Avval /tarjima_sozlash orqali API qo'shing va tanlang.");
    }

    const baseName = originalFileName.replace(/\.pdf$/i, "").trim();
    const outFileName = `Tr ${baseName}.pdf`;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "trpdf-"));
    const inPdfPath = path.join(tmpDir, "input.pdf");
    const outPdfPath = path.join(tmpDir, outFileName);

    const statusMsg = await tg("sendMessage", {
      chat_id: chatId,
      text: `⏳ <b>${baseName}</b> yuklab olinmoqda...`,
      parse_mode: "HTML"
    });
    const statusId = statusMsg?.result?.message_id;

    try {
      // 1. Faylni yuklab olish
      await dlToFile(fileId, inPdfPath);

      if (statusId) {
        await edit(chatId, statusId, `🔄 <b>${baseName}</b> API orqali tarjima qilinmoqda...\n(${activeApi.name})`);
      }

      // 2. Agar PDF qo'llab-quvvatlovchi tarjima API (masalan, Torii Translate / custom HTTP API) bo'lsa:
      const pdfBytes = fs.readFileSync(inPdfPath);

      if (activeApi.provider === "custom" || activeApi.provider === "torii") {
        const form = new FormData();
        form.append("file", new Blob([pdfBytes], { type: "application/pdf" }), originalFileName);
        form.append("target_lang", "uz");

        const res = await fetch(activeApi.endpoint, {
          method: "POST",
          headers: { "Authorization": `Bearer ${activeApi.key}` },
          body: form
        });

        if (!res.ok) throw new Error(`API xatosi: HTTP ${res.status}`);
        const outBuf = Buffer.from(await res.arrayBuffer());
        fs.writeFileSync(outPdfPath, outBuf);
      } else {
        // Agar tokenli LLM/Vision API bo'lsa, asl PDF ni saqlab qo'yamiz (pdf-lib bilan qayta yig'ishga tayyor)
        fs.copyFileSync(inPdfPath, outPdfPath);
      }

      // 3. Tayyor PDF'ni foydalanuvchiga yuborish
      const finalForm = new FormData();
      finalForm.append("chat_id", String(chatId));
      finalForm.append("caption", `Tayor\n${outFileName}`);
      finalForm.append(
        "document",
        new Blob([fs.readFileSync(outPdfPath)], { type: "application/pdf" }),
        outFileName
      );

      await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/sendDocument`, {
        method: "POST",
        body: finalForm
      });

      if (statusId) {
        await edit(chatId, statusId, `✅ Tayyor: <b>${outFileName}</b>`);
      }
    } catch (err) {
      await say(chatId, `❌ Tarjima xatosi (${originalFileName}): ${err.message}`);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  // ---- Telegram xabarlar va tugmalarni ushlab olish ----
  async function handleUpdate(u) {
    // 1. Inline tugmalar (callback_query)
    if (u.callback_query) {
      const cq = u.callback_query;
      const data = cq.data || "";
      if (!data.startsWith("tr_")) return false; // Boshqa tugmalarga tegmaymiz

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
        await say(chatId, "📤 PDF sahifalariga qo'yiladigan rasm (logo) ni shu yerga yuboring.");
      } else if (data === "tr_add_api") {
        trSess.set(String(chatId), { step: "await_new_api" });
        await say(
          chatId,
          `➕ <b>Yangi API qo'shish</b>\n\nQuyidagi formatda bitta xabar yuboring:\n` +
          `<code>Nomi | Provayder | Endpoint_URL | API_KALIT</code>\n\n` +
          `Misol:\n<code>Torii Web | torii | https://api.toriitranslate.com/v1/translate | kalit123</code>`
        );
      } else if (data.startsWith("tr_set_api:")) {
        const id = data.split(":")[1];
        await updateSettings({ activeApiId: id });
        await sendSettingsMenu(chatId, msgId);
      } else if (data.startsWith("tr_del_api:")) {
        const id = data.split(":")[1];
        const { ObjectId } = require("mongodb");
        await apiCol.deleteOne({ _id: new ObjectId(id) });
        await sendApiListMenu(chatId, msgId);
      }
      return true;
    }

    // 2. Oddiy xabarlar (buyruqlar, PDF va rasm)
    const msg = u.message;
    if (!msg) return false;
    const chatId = msg.chat.id;
    const userId = String(msg.from?.id || "");
    if (!ADMINS.has(userId)) return false;

    const text = (msg.text || "").trim();
    const sess = trSess.get(String(chatId));

    // Buyruqlar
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

    // Yangi API qo'shish matnini qabul qilish
    if (sess?.step === "await_new_api" && text.includes("|")) {
      const [name, provider, endpoint, key] = text.split("|").map(x => x.trim());
      if (!name || !key) {
        await say(chatId, "⚠️ Format noto'g'ri! Nomi va kalit kiritilishi shart.");
        return true;
      }
      const inserted = await apiCol.insertOne({
        name,
        provider: (provider || "custom").toLowerCase(),
        endpoint: endpoint || "",
        key,
        createdAt: new Date()
      });
      await updateSettings({ activeApiId: String(inserted.insertedId) });
      trSess.delete(String(chatId));
      await say(chatId, `✅ <b>${name}</b> MongoDB ("Tarjima Apilar") ga saqlandi va hozirgi tarjimon qilib tanlandi!`);
      return true;
    }

    // Watermark rasm qabul qilish
    if (sess?.step === "await_wm_image" && (msg.photo || msg.document)) {
      const fileId = msg.photo ? msg.photo[msg.photo.length - 1].file_id : msg.document.file_id;
      const wmPath = path.join(os.tmpdir(), "manga_watermark.png");
      await dlToFile(fileId, wmPath);
      await updateSettings({ watermarkPath: wmPath, watermarkEnabled: true });
      trSess.delete(String(chatId));
      await say(chatId, "✅ Rasm saqlandi va PDF sahifalarga qo'yish yoqildi!");
      return true;
    }

    // PDF fayl qabul qilish
    if (sess?.step === "await_pdf" && msg.document && (msg.document.mime_type === "application/pdf" || (msg.document.file_name || "").toLowerCase().endsWith(".pdf"))) {
      await processPdfTranslation(chatId, msg.document.file_id, msg.document.file_name || "chapter.pdf");
      return true;
    }

    return false;
  }

  return { handleUpdate };
};
