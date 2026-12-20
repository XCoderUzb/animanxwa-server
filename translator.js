// translator.js — Render yengil trigger + MongoDB sozlamalari (GitHub Actions 7GB RAM)
const fs = require("fs");
const os = require("os");
const path = require("path");
const { ObjectId } = require("mongodb");

const REPO_OWNER = "XCoderUzb";
const REPO_NAME = "animanxwa-server";
const WORKFLOW_FILE = "heavy-worker.yml";

const GEMINI_MODELS = [
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
  "gemini-4-hydrogen",
  "gemini-4-neon"
];

module.exports = function initTranslator({ tg, say, edit, db, ADMINS, dlToFile }) {
  const apiCol = db.collection("tarjima_apilar");
  const settingsCol = db.collection("tarjima_sozlamalari");
  const trSess = new Map();

  const esc = s => String(s ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));

  function isActive(chatId) {
    return trSess.has(String(chatId));
  }

  function cancel(chatId) {
    return trSess.delete(String(chatId));
  }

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

  async function sendSettingsMenu(chatId, messageId = null) {
    const s = await getActiveSettings();
    const apis = await getApis();
    const activeApi = apis.find(a => String(a._id) === String(s.activeApiId));
    const activeName = activeApi
      ? `${activeApi.name} (${activeApi.provider}${activeApi.model ? ":" + activeApi.model : ""})`
      : "Tanlanmagan";

    const text =
      `⚙️ <b>Tarjima sozlamalari</b> (GitHub Actions 7GB RAM)\n\n` +
      `🔹 <b>Hozirgi tarjimon:</b> ${esc(activeName)}\n` +
      `🔹 <b>Rasm (watermark):</b> ${s.watermarkEnabled ? "Yoqilgan ✅" : "O'chirilgan ❌"}\n` +
      `🔹 <b>Saqlangan API'lar:</b> ${apis.length} ta`;

    const kb = {
      inline_keyboard: [
        [
          { text: "🔑 Api sozlamalari", callback_data: "tr_apis" },
          { text: "🖼 Rasm sozlamalari", callback_data: "tr_img" }
        ],
        [
          { text: "🤖 Model tanlash", callback_data: "tr_models" },
          { text: `📌 ${activeName.slice(0, 18)}`, callback_data: "tr_pick_api" }
        ]
      ]
    };

    if (messageId) {
      return tg("editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text,
        parse_mode: "HTML",
        reply_markup: kb
      }).catch(() => {});
    }
    return tg("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", reply_markup: kb });
  }

  async function sendModelMenu(chatId, messageId) {
    const s = await getActiveSettings();
    const apis = await getApis();
    const activeApi = apis.find(a => String(a._id) === String(s.activeApiId));

    if (!activeApi) {
      return tg("editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text: "⚠️ Avval API tanlang yoki qo'shing.",
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: [[{ text: "⬅️ Orqaga", callback_data: "tr_back_settings" }]] }
      }).catch(() => {});
    }

    const rows = GEMINI_MODELS.map(m => {
      const isCur = activeApi.model === m;
      return [{ text: `${isCur ? "✅" : "⚪️"} ${m}`, callback_data: `tr_set_model:${activeApi._id}:${m}` }];
    });
    rows.push([{ text: "✍️ Model nomini qo'lda yozish", callback_data: `tr_custom_model:${activeApi._id}` }]);
    rows.push([{ text: "⬅️ Orqaga", callback_data: "tr_back_settings" }]);

    const text =
      `🤖 <b>Model tanlash</b>\n\n` +
      `API: <b>${esc(activeApi.name)}</b> (<code>${esc(activeApi.provider)}</code>)\n` +
      `Hozirgi model: <code>${esc(activeApi.model || "standart")}</code>`;

    return tg("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: rows }
    }).catch(() => {});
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
    }).catch(() => {});
  }

  async function sendImgSettingsMenu(chatId, messageId) {
    const s = await getActiveSettings();
    const exists = s.watermarkPath && fs.existsSync(s.watermarkPath);
    const text =
      `🖼 <b>Rasm (Watermark) sozlamalari</b>\n\n` +
      `Holati: <b>${s.watermarkEnabled ? "Yoqilgan ✅" : "O'chirilgan ❌"}</b>\n` +
      `Fayl: <code>${exists ? esc(path.basename(s.watermarkPath)) : "yo'q (qayta yuklang)"}</code>`;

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
    }).catch(() => {});
  }

  async function triggerGitHubTranslate(chatId, fileMeta, originalFileName) {
    const ghToken = process.env.GH_TOKEN;
    if (!ghToken) {
      return say(chatId, "❌ Render Environment'da <b>GH_TOKEN</b> topilmadi!");
    }

    const s = await getActiveSettings();
    const apis = await getApis();
    const activeApi = apis.find(a => String(a._id) === String(s.activeApiId));
    if (!activeApi) {
      return say(chatId, "⚠️ Hozirgi tarjimon tanlanmagan! /tarjima_sozlash orqali API tanlang.");
    }

    if (fileMeta.size && fileMeta.size > 20 * 1024 * 1024) {
      return say(
        chatId,
        "⚠️ Telegram Bot API 20 MB dan katta fayllarga to'g'ridan-to'g'ri havola bermaydi. Kichikroq PDF yuboring."
      );
    }

    const fileInfo = await tg("getFile", { file_id: fileMeta.fid });
    const fileUrl = `https://api.telegram.org/file/bot${process.env.BOT_TOKEN}/${fileInfo.file_path}`;

    const dispatchUrl = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/actions/workflows/${WORKFLOW_FILE}/dispatches`;
    const res = await fetch(dispatchUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${ghToken}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2022-11-28"
      },
      body: JSON.stringify({
        ref: "main",
        inputs: {
          task_type: "translate",
          chat_id: String(chatId),
          file_url: fileUrl,
          file_name: originalFileName,
          manga_id: "",
          chapter_num: "0",
          vip_flag: "0"
        }
      })
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`GitHub Actions dispatch xatosi (${res.status}): ${errText.slice(0, 180)}`);
    }

    return say(
      chatId,
      `📤 <b>GitHub Actions (7 GB RAM)</b> ga yuborildi!\n` +
        `Fayl: <b>${esc(originalFileName)}</b>\n` +
        `API: <code>${esc(activeApi.name)}</code> (${esc(activeApi.model || "standart")})\n` +
        `Render RAM sarflanmaydi — tayyor bo'lgach <code>Tayor</code> sarlavhasi bilan yuboriladi.`
    );
  }

  async function handleUpdate(u) {
    if (u.callback_query) {
      const cq = u.callback_query;
      const data = cq.data || "";
      if (!data.startsWith("tr_")) return false;

      const chatId = cq.message?.chat?.id;
      const msgId = cq.message?.message_id;
      if (!chatId || !ADMINS.has(String(cq.from.id))) return true;

      await tg("answerCallbackQuery", { callback_query_id: cq.id }).catch(() => {});

      if (data === "tr_apis" || data === "tr_pick_api") {
        await sendApiListMenu(chatId, msgId);
      } else if (data === "tr_models") {
        await sendModelMenu(chatId, msgId);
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
        await say(chatId, "📤 PDF sahifalariga qo'yiladigan rasm (logo) ni yuboring. Bekor qilish: /stop");
      } else if (data === "tr_add_api") {
        trSess.set(String(chatId), { step: "await_new_api" });
        await say(
          chatId,
          `➕ <b>Yangi API qo'shish</b>\n\n` +
            `Format:\n<code>Nomi | Provayder | Endpoint_URL | API_KALIT | Model(ixtiyoriy)</code>\n\n` +
            `Provayderlar: <code>gemini</code>, <code>openrouter</code>, <code>groq</code>, <code>torii</code>\nBekor qilish: /stop`
        );
      } else if (data.startsWith("tr_set_model:")) {
        const [, apiId, modelName] = data.split(":");
        if (ObjectId.isValid(apiId) && modelName) {
          await apiCol.updateOne({ _id: new ObjectId(apiId) }, { $set: { model: modelName } });
        }
        await sendModelMenu(chatId, msgId);
      } else if (data.startsWith("tr_custom_model:")) {
        const apiId = data.split(":")[1];
        trSess.set(String(chatId), { step: "await_custom_model", apiId });
        await say(chatId, "✍️ Model nomini yozing (masalan: <code>gemini-3.8-flash</code>). Bekor qilish: /stop");
      } else if (data.startsWith("tr_set_api:")) {
        const id = data.split(":")[1];
        await updateSettings({ activeApiId: id });
        await sendSettingsMenu(chatId, msgId);
      } else if (data.startsWith("tr_del_api:")) {
        const id = data.split(":")[1];
        if (ObjectId.isValid(id)) {
          await apiCol.deleteOne({ _id: new ObjectId(id) });
        }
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
      await say(chatId, "📚 Tarjima qilinadigan <b>PDF</b> fayllarni yuboring (7 GB RAM GitHub Actions). Tugagach /stop yozing.");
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

    if (sess?.step === "await_custom_model") {
      const cleanModel = text.replace(/^models\//i, "").trim();
      if (!cleanModel) {
        await say(chatId, "⚠️ Model nomi bo'sh bo'lmasin.");
        return true;
      }
      if (ObjectId.isValid(sess.apiId)) {
        await apiCol.updateOne({ _id: new ObjectId(sess.apiId) }, { $set: { model: cleanModel } });
      }
      trSess.delete(String(chatId));
      await say(chatId, `✅ Model yangilandi: <code>${esc(cleanModel)}</code>`);
      return true;
    }

    if (sess?.step === "await_new_api") {
      if (!text.includes("|")) {
        await say(chatId, "⚠️ Format noto'g'ri! <code>Nomi | Provayder | Endpoint_URL | API_KALIT | Model</code> ko'rinishida yuboring (yoki /stop).");
        return true;
      }
      const [name, provider, endpoint, key, model] = text.split("|").map(x => x.trim());
      if (!name || !key) {
        await say(chatId, "⚠️ Format noto'g'ri! Nomi va kalit shart.");
        return true;
      }
      const prov = (provider || "custom").toLowerCase();
      const inserted = await apiCol.insertOne({
        name,
        provider: prov,
        endpoint: endpoint || "",
        key,
        model: (model || (prov === "gemini" ? "gemini-3.8-flash" : "")).replace(/^models\//i, ""),
        createdAt: new Date()
      });
      await updateSettings({ activeApiId: String(inserted.insertedId) });
      trSess.delete(String(chatId));
      await say(chatId, `✅ <b>${esc(name)}</b> saqlandi va hozirgi tarjimon qilib tanlandi!`);
      return true;
    }

    if (sess?.step === "await_wm_image" && (msg.photo || msg.document)) {
      const fileId = msg.photo ? msg.photo[msg.photo.length - 1].file_id : msg.document.file_id;
      const wmPath = path.join(os.tmpdir(), "manga_watermark.png");
      await dlToFile({ chat: chatId, mid: msg.message_id, fid: fileId, size: 0, name: "wm" }, wmPath);
      await updateSettings({ watermarkPath: wmPath, watermarkEnabled: true });
      trSess.delete(String(chatId));
      await say(chatId, "✅ Rasm saqlandi va sozlamalar yangilandi!");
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
      try {
        await triggerGitHubTranslate(chatId, fileMeta, fileMeta.name);
      } catch (err) {
        await say(chatId, `❌ Xato: ${esc(err.message)}`);
      }
      return true;
    }

    return false;
  }

  return { handleUpdate, isActive, cancel };
};
