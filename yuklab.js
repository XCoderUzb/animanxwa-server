// yuklab.js — ilovani bot orqali berish. GitHub Releases dagi yangi APK/EXE ni o'zi oladi, Telegramga bir marta yuklaydi,
// keyin hammaga nusxa (copyMessage) qilib yuboradi. Yangi versiya chiqsa eskisi almashtiriladi.
const fs = require("fs"), os = require("os"), path = require("path");
const { Readable } = require("stream"), { pipeline } = require("stream/promises");
module.exports = function ({ tg, say, ADMINS, C, TOKEN, mtClient, MT_ON }) {
  const REPO = process.env.APP_REPO || "XCoderUzb/AniManxwa-app";
  const STORE = process.env.APP_STORE_CHAT || [...ADMINS][0]; // fayl saqlanadigan chat (yopiq kanal ID si yoki admin)
  const APPS = { android: { tag: "android", file: "AniManxwa.apk", name: "Android (APK)", tip: "O'rnatishda «Noma'lum manbalardan o'rnatish» ruxsatini bering." },
    windows: { tag: "windows", file: "AniManxwa-Setup.exe", name: "Windows (.exe)", tip: "Windows ogohlantirsa: «More info» → «Run anyway»." } };
  const BUSY = {}, CHECKED = {}, TOLD = {};
  const link = k => `https://github.com/${REPO}/releases/download/${APPS[k].tag}/${APPS[k].file}`;
  const get = k => C.findOne({ _id: "appfile:" + k });

  async function latest(k) {
    const h = { "User-Agent": "animanxwa-bot", Accept: "application/vnd.github+json", ...(process.env.GITHUB_TOKEN ? { Authorization: "Bearer " + process.env.GITHUB_TOKEN } : {}) };
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/tags/${APPS[k].tag}`, { headers: h, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw Error("GitHub: HTTP " + r.status);
    const a = ((await r.json()).assets || []).find(x => x.name == APPS[k].file);
    if (!a) throw Error(APPS[k].file + " release ichida yo'q");
    return a;
  }
  async function upload(file, size, caption) {
    if (size < 49 * 1048576) { // kichik fayl: oddiy Bot API
      const fd = new FormData(); fd.append("chat_id", String(STORE)); fd.append("caption", caption); fd.append("disable_notification", "true");
      fd.append("document", new Blob([fs.readFileSync(file)]), path.basename(file));
      const j = await (await fetch(`https://api.telegram.org/bot${TOKEN}/sendDocument`, { method: "POST", body: fd })).json();
      if (!j.ok) throw Error(j.description); return j.result.message_id;
    }
    if (!MT_ON) throw Error("Fayl 50 MB dan katta: TG_API_ID va TG_API_HASH kerak");
    const { Api } = require("telegram"), big = require("big-integer"), id = String(STORE), c = await mtClient();
    const peer = id.startsWith("-100") ? new Api.InputPeerChannel({ channelId: big(id.slice(4)), accessHash: big(0) }) : new Api.InputPeerUser({ userId: big(id), accessHash: big(0) });
    const m = await c.sendFile(peer, { file, caption, forceDocument: true, silent: true, workers: 1 });
    return m.id;
  }
  async function doSync(k) {
    const a = await latest(k), key = a.id + ":" + a.size, old = await get(k);
    CHECKED[k] = Date.now();
    if (old && old.key == key) return old;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "app-")), file = path.join(dir, APPS[k].file);
    try {
      const r = await fetch(a.browser_download_url, { headers: { "User-Agent": "animanxwa-bot" } });
      if (!r.ok) throw Error("Yuklab olish: HTTP " + r.status);
      await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(file));
      if (fs.statSync(file).size !== a.size) throw Error("Fayl to'liq yuklanmadi");
      const msg = await upload(file, a.size, `AniManxwa ${APPS[k].name}`);
      const doc = { key, chat: STORE, msg, at: Date.now() };
      await C.updateOne({ _id: "appfile:" + k }, { $set: doc }, { upsert: true });
      if (old) await tg("deleteMessage", { chat_id: old.chat, message_id: old.msg }).catch(() => {}); // eski versiya
      ADMINS.forEach(x => say(x, `📦 Botdagi <b>${APPS[k].name}</b> yangilandi (${(a.size / 1048576).toFixed(1)} MB).`));
      return doc;
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
  const sync = k => BUSY[k] || (BUSY[k] = doSync(k).catch(e => {
    console.error("yuklab:", k, e.message);
    if (TOLD[k] != e.message) { TOLD[k] = e.message; ADMINS.forEach(x => say(x, `⚠️ ${APPS[k].name} botga yuklanmadi: ${String(e.message).replace(/[<>&]/g, "")}`)); }
    return null;
  }).finally(() => { delete BUSY[k]; }));

  const copy = (id, k, d) => tg("copyMessage", { chat_id: id, from_chat_id: d.chat, message_id: d.msg, caption: `📲 <b>AniManxwa</b> — ${APPS[k].name}\n${APPS[k].tip}`, parse_mode: "HTML" });
  async function give(id, k) {
    let d = await get(k);
    if (d && Date.now() - (CHECKED[k] || 0) > 6e5) sync(k); // fonda tekshiriladi, foydalanuvchi kutmaydi
    if (d) { try { return await copy(id, k, d); } catch (e) { console.error("yuklab copy:", e.message); if (!/message to copy not found/i.test(e.message)) throw e; await C.deleteOne({ _id: "appfile:" + k }); } }
    await say(id, "⏳ Fayl tayyorlanmoqda, biroz kuting...");
    d = await sync(k);
    if (d) return copy(id, k, d);
    await say(id, "Hozircha faylni bot orqali yuborib bo'lmadi. Keyinroq urinib ko'ring.", [[{ text: "Saytdan yuklab olish", url: link(k) }]]);
  }
  const all = () => (async () => { for (const k in APPS) await sync(k); })();
  setTimeout(all, 30000); setInterval(all, 6e5);

  async function handle(u) {
    const m = u.message; if (!m || m.chat.type !== "private") return false;
    const x = /^\/start(?:@\w+)?\s+(android|windows)_yuklab-olish$/i.exec((m.text || "").trim()); if (!x) return false;
    await give(m.chat.id, x[1].toLowerCase()).catch(e => (console.error("yuklab:", e.message), say(m.chat.id, "Yuborib bo'lmadi, qayta urinib ko'ring.")));
    return true;
  }
  return { handle };
};
