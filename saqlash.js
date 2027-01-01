// saqlash.js — o'zingiz egasi/admini bo'lgan (saqlash taqiqlangan) kanallardan kontentni botga qaytarib beradi.
// Buyruq: /saqla https://t.me/c/123/45   |   /saqla https://t.me/c/123/45-80   |   /saqla stop
const fs = require("fs"), os = require("os"), path = require("path");
module.exports = ({ say, esc, ADMINS, userClient, mtClient, MT_ON }) => {
  const MAX = 500, sleep = ms => new Promise(r => setTimeout(r, ms));
  let job = null;

  const parse = s => {
    const m = /^(?:https?:\/\/)?t\.me\/(?:c\/(\d+)|([a-z]\w{3,31}))(?:\/\d+)?\/(\d+)(?:-(\d+))?(?:\?\S*)?$/i.exec(s);
    return m ? { ch: m[1] ? "-100" + m[1] : m[2], from: +m[3], to: +(m[4] || m[3]) } : null;
  };

  async function retry(fn) { // Telegram "kutib turing" desa, kutib qayta urinadi
    for (let i = 0; ; i++) {
      try { return await fn(); }
      catch (e) { if (!e.seconds || e.seconds > 600 || i >= 3) throw e; await sleep((e.seconds + 2) * 1000); }
    }
  }

  async function sendOne(user, bot, peer, msg) {
    const text = msg.message || "", formattingEntities = msg.entities;
    const photo = msg.media && msg.media.photo, doc = msg.media && msg.media.document;
    if (!photo && !doc) {
      if (!text) return false; // so'rovnoma, joylashuv va h.k.
      await retry(() => bot.sendMessage(peer, { message: text, formattingEntities }));
      return true;
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "saq-"));
    try {
      const attrs = doc ? doc.attributes : [], has = n => attrs.some(a => a.className === n);
      const named = attrs.find(a => a.className === "DocumentAttributeFilename");
      const ext = photo ? "jpg" : ({ "application/x-tgsticker": "tgs", "audio/ogg": "ogg", "audio/mpeg": "mp3" }[doc.mimeType] || (doc.mimeType || "").split("/")[1] || "bin");
      const file = path.join(dir, path.basename((named && named.fileName) || `${msg.id}.${ext}`));
      await retry(() => user.downloadMedia(msg, { outputFile: file }));
      const media = has("DocumentAttributeVideo") || has("DocumentAttributeAudio") || has("DocumentAttributeSticker") || has("DocumentAttributeAnimated");
      await retry(() => bot.sendFile(peer, { file, caption: text, formattingEntities, attributes: attrs, forceDocument: !!doc && !media, supportsStreaming: true, workers: 1 }));
      return true;
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }

  async function run(chatId, p) {
    const user = await userClient();
    const entity = await user.getEntity(p.ch);
    // faqat ulangan akkaunt egasi yoki admini bo'lgan kanal/guruh
    if (entity.left || !(entity.creator || entity.adminRights)) return say(chatId, "⛔ Ulangan akkauntingiz bu kanalda egasi yoki admin emas.");
    const bot = await mtClient();
    const { Api } = require("telegram"), big = require("big-integer");
    const peer = new Api.InputPeerUser({ userId: big(String(chatId)), accessHash: big(0) });

    const ids = Array.from({ length: p.to - p.from + 1 }, (_, i) => p.from + i);
    if (ids.length === 1) { // albom bo'lsa, hammasini olamiz
      const near = Array.from({ length: 19 }, (_, i) => p.from - 9 + i).filter(n => n > 0);
      const list = await retry(() => user.getMessages(entity, { ids: near }));
      const main = list.find(m => m && m.id === p.from);
      if (main && main.groupedId) ids.splice(0, 1, ...list.filter(m => m && String(m.groupedId) === String(main.groupedId)).map(m => m.id));
    }

    let ok = 0, skip = 0, fail = 0;
    await say(chatId, `⏳ Boshlandi: ${ids.length} ta xabar. To'xtatish: /saqla stop`);
    for (const id of ids) {
      if (job.stop) break;
      try {
        const [msg] = await retry(() => user.getMessages(entity, { ids: [id] }));
        if (!msg || msg.className === "MessageEmpty" || msg.action) { skip++; continue; }
        (await sendOne(user, bot, peer, msg)) ? ok++ : skip++;
      } catch (e) {
        fail++; console.error("saqlash:", id, e.message);
        await say(chatId, `⚠️ ${id}-post: ${esc(e.message)}`);
      }
      await sleep(1500);
    }
    await say(chatId, `✅ Tugadi. Yuborildi: ${ok}, o'tkazildi: ${skip}, xato: ${fail}.`);
  }

  async function handle(u) {
    const m = u.message;
    if (!m || !m.from || m.chat.type !== "private" || !ADMINS.has(String(m.from.id))) return false;
    const x = /^\/saqla(?:@\w+)?(?:\s+(.*))?$/i.exec((m.text || "").trim()); if (!x) return false;
    const chatId = m.chat.id, arg = (x[1] || "").trim(), p = parse(arg);
    if (/^stop$/i.test(arg)) { if (job) job.stop = true; await say(chatId, job ? "⏹ To'xtatilmoqda..." : "Hozir ish yo'q."); }
    else if (!p || p.from < 1 || p.to < p.from || p.to - p.from >= MAX) await say(chatId, `Post havolasini yuboring:\n<code>/saqla https://t.me/c/123/45</code>\nyoki oraliq (ko'pi ${MAX} ta):\n<code>/saqla https://t.me/c/123/45-80</code>`);
    else if (!MT_ON) await say(chatId, "Serverda TG_API_ID va TG_API_HASH kerak.");
    else if (job) await say(chatId, "Oldingi ish hali tugamadi. To'xtatish: /saqla stop");
    else { // fonda ishlaydi, bot boshqa buyruqlarga javob beraveradi
      job = { stop: false };
      run(chatId, p).catch(e => { console.error("saqlash:", e.message); say(chatId, "❌ " + esc(e.message)); }).finally(() => { job = null; });
    }
    return true;
  }
  return { handle };
};
