// kanal.js — kanallarga avtomatik post, guruhlarda manga nomiga javob va «Bot orqali o'qish» (Mini App) posti.
// bot.js dan ulanadi: require("./kanal")({...}) -> { handle, onChapter, readerPost }
module.exports = function (X) {
  const { tg, say, esc, ADMINS, C, db, M, sharp, TOKEN, slug, accOf, loader } = X;
  const CH = db.collection("chposts");
  const B = (t, d) => ({ text: t, callback_data: d });
  const attr = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const BTN = { web: "𝗪𝗘𝗕", app: "𝗜𝗹𝗼𝘃𝗮", bot: "𝗕𝗼𝘁 𝗼𝗿𝗾𝗮𝗹𝗶 𝗼'𝗾𝗶𝘀𝗵", start: "𝗢'𝗾𝗶𝘀𝗵𝗻𝗶 𝗕𝗼𝘀𝗵𝗹𝗮𝘀𝗵", cont: "𝗗𝗮𝘃𝗼𝗺𝗶𝗻𝗶 𝗼𝗾𝗶𝘀𝗵" };
  const T_CH = `📖 <b>{title}</b> ◉ BOB - {range}\n<blockquote>📖 {event}\n📚 Mavjud boblar: {count}ta BOB\n📥 Ilovamizni <a href="{download}">Yuklab Oling</a></blockquote>\n\n📢 Asosiy kanal: {channel}`;
  const T_GR = `📖 <b>{title}</b> ◉ {type}\n<blockquote>📚 Mavjud boblar: {count}ta BOB\n📥 Ilovamizni <a href="{download}">Yuklab Oling</a></blockquote>\n\n📢 Asosiy kanal: {channel}`;
  const T_RD = `📖 <b>{title}</b> ◉ {type}\n<blockquote>📚 Mavjud boblar: {count}ta BOB\n🏷 {genres}</blockquote>{progress}`;
  const BT_CH = `${BTN.web} | {web} || ${BTN.app} | {app}\n${BTN.bot} | {bot}`, BT_RD = `${BTN.web} | {web} || ${BTN.app} | {app}`;
  const DEF = () => ({ list: [], grps: [], tmpl: T_CH, gtmpl: T_GR, rtmpl: T_RD, btns: BT_CH, gbtns: BT_CH, rbtns: BT_RD, delay: 60, links: { reader: "https://xcoderuzb.github.io/AniManxwa-reader/", site: "https://xcoderuzb.github.io/AniManxwa-site/", dl: "https://xcoderuzb.github.io/AniManxwa-site/yuklab-olish", channel: "@AniManxwa", mini: "" } });
  let CFG = null;
  async function cfg() { if (CFG) return CFG; const d = DEF(), s = (await C.findOne({ _id: "chan" })) || {}; for (const k of Object.keys(d)) if (s[k] !== undefined) d[k] = (d[k] && typeof d[k] == "object" && !Array.isArray(d[k])) ? { ...d[k], ...s[k] } : s[k]; return CFG = d; }
  const save = async () => { const { list, grps, tmpl, gtmpl, rtmpl, btns, gbtns, rbtns, delay, links } = CFG; await C.updateOne({ _id: "chan" }, { $set: { list, grps, tmpl, gtmpl, rtmpl, btns, gbtns, rbtns, delay, links } }, { upsert: true }); };
  let apiBaseCache, apiBaseValue = "";
  const API_CONFIG_URLS = [
    "https://server.zerion.uz/api.js",
    "https://xcoderuzb.github.io/AniManxwa-server-config/api.js"
  ];
  async function loadApiBase() {
    let lastError;
    for (const url of API_CONFIG_URLS) {
      try {
        const r = await fetch(url + "?t=" + Date.now(), { cache: "no-store", signal: AbortSignal.timeout(5000) });
        if (!r.ok) throw Error("HTTP " + r.status);
        const source = await r.text();
        const match = source.match(/window\.ANIMANXWA_API\s*=\s*["'](https:\/\/[^"']+)["']/);
        if (!match) throw Error("Markaziy faylda API manzili topilmadi");
        return match[1].replace(/\/+$/, "");
      } catch (e) {
        lastError = e;
      }
    }
    throw lastError || Error("Markaziy API konfiguratsiyasi topilmadi");
  }
  // Manzil bir marta o'qiladi va saqlanadi. Qayta o'qish faqat /server buyrug'i bilan.
  const API_BASE = async () => {
    if (!apiBaseCache) apiBaseCache = loadApiBase()
      .then(url => (apiBaseValue = url))
      .catch(e => { console.error("Markaziy API manzili olinmadi:", e.message); apiBaseCache = null; return apiBaseValue; });
    return apiBaseCache;
  };
  async function refreshApi() {
    const url = await loadApiBase();
    apiBaseValue = url; apiBaseCache = Promise.resolve(url);
    return url;
  }
  let ME = null; const me = async () => ME || (ME = await tg("getMe").catch(() => ({ id: 0, username: process.env.BOT_USERNAME || "" })));
  const botUser = async () => process.env.BOT_USERNAME || (await me()).username || "";

  // ---------- havolalar va shablon ----------
  const typeKey = t => { const x = String(t || "manga").toLowerCase(); return x == "novella" ? "novel" : x; };
  const payloadOf = mg => { const p = `${typeKey(mg.type)}_${slug(mg.title) || mg._id}`; return p.length <= 64 && /^[A-Za-z0-9_-]+$/.test(p) ? p : "id_" + mg._id; };
  async function urls(mg) {
    const c = await cfg(), L = c.links, tp = String(mg.type || "manga").toLowerCase(), sl = slug(mg.title) || mg._id, bu = await botUser(), q = `?t=${tp}&s=${encodeURIComponent(sl)}`;
    return { web: L.reader + q, app: L.site + q, download: L.dl, bot: bu ? `https://t.me/${bu}?start=${payloadOf(mg)}` : "", channel: L.channel };
  }
  const render = (t, v) => String(t).replace(/\{(\w+)\}/g, (m, k) => v[k] !== undefined ? v[k] : m);
  const kbOf = (text, u) => { const rows = []; for (const line of String(text).split("\n")) { const row = []; for (const part of line.split("||")) { const i = part.lastIndexOf("|"); if (i < 0) continue; const t = part.slice(0, i).trim(), url = render(part.slice(i + 1).trim(), u).trim(); if (t && /^(https?:\/\/|tg:\/\/)/i.test(url)) row.push({ text: t.slice(0, 60), url }); } if (row.length) rows.push(row); } return rows; };
  async function cardOf(mg, tpl, btns, extra) {
    const c = await cfg(), u = await urls(mg), count = (mg.chapters || []).length;
    const v = { title: esc(mg.title), type: esc(mg.type || ""), count, genres: esc((mg.genres || []).join(", ") || "—"), desc: esc(String(mg.desc || "").slice(0, 300)), download: attr(u.download), channel: esc(u.channel), web: attr(u.web), app: attr(u.app), bot: attr(u.bot), id: mg._id, range: "", event: "", progress: "", ...(extra || {}) };
    return { text: render(tpl, v), rows: kbOf(btns, u) };
  }

  // ---------- rasm va yuborish ----------
  const CV = new Map();
  async function coverBuf(mg) {
    const c = String(mg.cover || ""); if (!c) return null;
    try { let buf; if (/^data:image\//.test(c)) buf = Buffer.from(c.split(",")[1], "base64"); else if (/^https?:\/\//.test(c)) { const r = await fetch(c, { signal: AbortSignal.timeout(20000) }); if (!r.ok) return null; buf = Buffer.from(await r.arrayBuffer()); } else return null;
      return await sharp(buf, { failOn: "none" }).rotate().resize({ width: 1000, height: 1600, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer(); } catch (e) { return null; }
  }
  async function upPhoto(base, buf) {
    const fd = new FormData(); for (const [k, v] of Object.entries(base)) fd.append(k, typeof v == "object" ? JSON.stringify(v) : String(v)); fd.append("photo", new Blob([buf], { type: "image/jpeg" }), "cover.jpg");
    const r = await (await fetch(`https://api.telegram.org/bot${TOKEN}/sendPhoto`, { method: "POST", body: fd, signal: AbortSignal.timeout(60000) })).json(); if (!r.ok) throw Error(r.description || "sendPhoto xatosi"); return r.result;
  }
  async function sendCard(chat, mg, card, extra = {}) { // muqova + matn + tugmalar (muqova bir marta yuklanadi, keyin file_id bilan)
    const markup = card.rows.length ? { inline_keyboard: card.rows } : undefined, key = String(mg.cover || "").slice(-80), hit = CV.get(mg._id);
    const base = { chat_id: chat, parse_mode: "HTML", caption: card.text, ...extra, ...(markup ? { reply_markup: markup } : {}) };
    if (card.text.length <= 1024) {
      if (hit && hit.key == key) { try { return await tg("sendPhoto", { ...base, photo: hit.fid }); } catch (e) { CV.delete(mg._id); } }
      const buf = await coverBuf(mg);
      if (buf) { const r = await upPhoto(base, buf), ph = r.photo; if (ph && ph.length) CV.set(mg._id, { key, fid: ph[ph.length - 1].file_id }); return r; }
    }
    const { caption, ...rest } = base; return tg("sendMessage", { ...rest, text: card.text, link_preview_options: { is_disabled: true } });
  }

  // ---------- post turlari (kanal va guruh filtrlari) ----------
  const F = [["manga", "Manga"], ["manhwa", "Manhwa"], ["manhua", "Manhua"], ["novel", "Novella"], ["ord", "Oddiy"], ["adult", "18+"]];
  const isOn = (x, k) => k == "adult" ? !!x.adult : x[k] !== false; // eski yozuvlarda 18+ o'chiq, qolganlari yoniq
  const allows = (x, mg) => isOn(x, mg.age >= 18 ? "adult" : "ord") && isOn(x, typeKey(mg.type));
  const flip = (x, k) => { if (F.some(f => f[0] == k)) x[k] = !isOn(x, k); };
  const filterRows = (x, pre) => { const b = F.map(([k, t]) => B(`${isOn(x, k) ? "✅" : "❌"} ${t}`, `${pre}:${k}`)); return [b.slice(0, 2), b.slice(2, 4), b.slice(4, 6)]; };
  const pairs = a => a.reduce((r, x, i) => (i % 2 ? r[r.length - 1].push(x) : r.push([x]), r), []);

  // ---------- kanallarga avtomatik post ----------
  const PEND = new Map();
  function onChapter(mg, ch) { // server har bir yangi bobdan keyin chaqiradi (bot orqali ham, panel orqali ham)
    if (!mg || !ch || mg._id == null) return; let p = PEND.get(mg._id); if (!p) { p = { nums: new Set(), t0: Date.now(), timer: null }; PEND.set(mg._id, p); }
    (ch.nums || [ch.num]).forEach(n => p.nums.add(n)); clearTimeout(p.timer);
    C.updateOne({ _id: "cp:" + mg._id }, { $set: { nums: [...p.nums], at: Date.now() } }, { upsert: true }).catch(() => {});
    cfg().then(c => { const wait = Date.now() - p.t0 > 10 * 60000 ? 0 : Math.max(0, (+c.delay || 0)) * (+process.env.POST_DELAY_SCALE || 1000); p.timer = setTimeout(() => flush(mg._id).catch(e => console.error("kanal post:", e.message)), wait); });
  }
  async function flush(mid) {
    const p = PEND.get(mid); if (!p) return; PEND.delete(mid); C.deleteOne({ _id: "cp:" + mid }).catch(() => {});
    const mg = await M.findOne({ _id: mid }); if (!mg) return; const c = await cfg(), nums = [...p.nums].sort((a, b) => a - b), count = (mg.chapters || []).length;
    const event = count - nums.length <= 0 ? "Yangi Manga qo'shildi" : nums.length > 1 ? "Yangi boblar qo'shildi" : "Yangi bob qo'shildi", range = nums.length == 1 ? String(nums[0]) : nums[0] + "-" + nums[nums.length - 1];
    const card = await cardOf(mg, c.tmpl, c.btns, { range, event }), ok = [], bad = [];
    for (const ch of c.list.filter(x => x.on)) {
      if (!allows(ch, mg)) continue; if (mg.owner && !ch.trs) continue; // tur, 18+ va tarjimon boblari faqat ruxsat berilgan kanallarga
      try {
        if (ch.replace) { const olds = await CH.find(ch.replace == 2 ? { chan: ch.id } : { chan: ch.id, mid }).toArray(); for (const o of olds) { await tg("deleteMessage", { chat_id: ch.id, message_id: o.msg }).catch(() => {}); await CH.deleteOne({ _id: o._id }); } }
        const r = await sendCard(ch.id, mg, card); await CH.insertOne({ chan: ch.id, mid, msg: r.message_id, at: Date.now(), delAt: ch.ttl ? Date.now() + ch.ttl * 3600e3 : 0 }); ok.push(ch.title || ch.id);
      } catch (e) { bad.push(`${ch.title || ch.id}: ${e.message}`); }
    }
    if (ok.length || bad.length) for (const a of ADMINS) tg("sendMessage", { chat_id: a, parse_mode: "HTML", text: `📡 «${esc(mg.title)}» (${range}-bob): ${ok.length} ta kanalga post qilindi${bad.length ? `\n⚠️ ${bad.map(esc).join("\n⚠️ ")}` : ""}` }).catch(() => {});
  }
  async function sweep() { // muddati o'tgan postlarni o'chiradi (Telegram: faqat 48 soatgacha)
    for (const d of await CH.find({ delAt: { $gt: 0, $lte: Date.now() } }).toArray()) { await tg("deleteMessage", { chat_id: d.chan, message_id: d.msg }).catch(() => {}); await CH.deleteOne({ _id: d._id }); }
    await CH.deleteMany({ at: { $lt: Date.now() - 3 * 864e5 }, delAt: 0 }).catch(() => {}); // eski yozuvlar to'planib qolmasin
  }
  setInterval(() => sweep().catch(e => console.error("sweep:", e.message)), +process.env.KANAL_SWEEP_MS || 60000);
  setTimeout(async () => { try { await sweep(); if (process.env.LOCAL_BOT === "true") return; for (const d of await C.find({ _id: { $regex: "^cp:" } }).toArray()) { const mid = +d._id.slice(3); if (!PEND.has(mid)) { PEND.set(mid, { nums: new Set(d.nums || []), t0: d.at || Date.now(), timer: setTimeout(() => flush(mid).catch(() => {}), 3000) }); } } } catch (e) { console.error("kanal restore:", e.message); } }, +process.env.RESTORE_DELAY_MS || 25000);

  // ---------- Bot orqali o'qish (deep link) ----------
  async function findByPayload(pl) {
    const m = /^(manga|manhwa|manhua|novel|novella)_(.+)$/i.exec(pl), n = /^id_(\d+)$/.exec(pl); if (n) return M.findOne({ _id: +n[1] }); if (!m) return null;
    const tp = m[1].toLowerCase() == "novel" ? "novella" : m[1].toLowerCase(), sl = m[2].toLowerCase(), all = await M.find({}, { projection: { title: 1, type: 1 } }).toArray();
    const f = all.find(x => String(x.type).toLowerCase() == tp && slug(x.title) == sl) || all.find(x => slug(x.title) == sl); return f ? M.findOne({ _id: f._id }) : null;
  }
  const isReadPayload = pl => /^((manga|manhwa|manhua|novel|novella)_.+|id_\d+)$/i.test(pl || "");
  async function readerPost(id, from, payload) {
    const done = loader ? await loader(id) : async () => {};
    try {
      const mg = await findByPayload(payload), c = await cfg(); if (!mg) return say(id, "😕 Bunday manga topilmadi. Havola eskirgan bo'lishi mumkin.");
      const u = await urls(mg);
      if (mg.age >= 18) { // muqovasiz xabar; yosh Mini App ichida tekshiriladi
        const mini = (process.env.MINI_URL || c.links.mini || (c.links.reader + "mini/")), kb = [[{ text: BTN.start, web_app: { url: `${mini}${mini.includes("?") ? "&" : "?"}m=${mg._id}` } }], [{ text: BTN.app, url: u.app }]];
        return say(id, `🔞 <b>${esc(mg.title)}</b> 18+ toifasida. O'qish uchun ro'yxatdan o'tib, yoshingizni tasdiqlang.`, kb);
      }
      const a = await accOf(from.id), rc = a && a.data && a.data.rc && a.data.rc[mg._id]; let last = null;
      if (rc) for (const k in rc) if (!last || (rc[k].t || 0) > (last.t || 0)) last = { cid: +k, ...rc[k] };
      const chap = last && (mg.chapters || []).find(x => x.id == last.cid), cont = !!chap;
      const progress = cont ? `\n\n📍 ${chap.done || last.d ? `<b>${chap.num}-bob</b>ni o'qib bo'lgansiz` : `Siz <b>${chap.num}-bobda</b> to'xtagansiz`}` : "";
      const card = await cardOf(mg, c.rtmpl, c.rbtns, { progress }), mini = (process.env.MINI_URL || c.links.mini || (c.links.reader + "mini/")), api = await API_BASE(), rows = [];
      if (mini && api) rows.push([{ text: cont ? BTN.cont : BTN.start, web_app: { url: `${mini}${mini.includes("?") ? "&" : "?"}m=${mg._id}&api=${encodeURIComponent(api)}` } }]);
      card.rows = [...rows, ...card.rows];
      return await sendCard(id, mg, card, { protect_content: true }); // xabarni uzatish/saqlash taqiqlanadi
    } finally { await done(); }
  }

  // ---------- guruhlarda manga nomiga javob ----------
  const norm = s => " " + String(s || "").toLowerCase().replace(/[ʻ'’‘`´]/g, "").replace(/[^a-z0-9\u0400-\u04ff]+/g, " ").trim() + " ";
  let IDX = { t: 0, list: [] };
  async function index() { if (Date.now() - IDX.t < 60000) return IDX.list; const l = await M.find({}, { projection: { title: 1, age: 1, off: 1 } }).toArray(); IDX = { t: Date.now(), list: l.filter(x => x.title && !x.off).map(x => ({ id: x._id, nt: norm(x.title), age: x.age || 0 })).filter(x => x.nt.trim().length >= 4) }; return IDX.list; }
  const findMention = async text => { const nt = norm(text); let best = null; for (const it of await index()) { const core = it.nt.trim(); if (!core.includes(" ") && core.length < 5) continue; const i = nt.indexOf(" " + core); if (i < 0) continue; const tail = nt.slice(i + 1 + core.length, i + 1 + core.length + 9); if (!/^[a-z]{0,6}( |$)/.test(tail)) continue; if (!best || core.length > best.core.length) best = { id: it.id, core }; } return best; };
  const COOL = new Map();
  async function groupMsg(m) {
    const c = await cfg(), g = c.grps.find(x => x.id == m.chat.id); if (!g || g.on === false) return false; const text = m.text || m.caption || ""; if (text.length < 4 || text.length > 500 || text.startsWith("/") || (m.from && m.from.is_bot)) return false;
    const hit = await findMention(text); if (!hit) return false; const now = Date.now(), k1 = m.chat.id, k2 = m.chat.id + ":" + hit.id, gap = +process.env.GROUP_COOL_MS || 15000, same = +process.env.GROUP_SAME_MS || 600000;
    if (now - (COOL.get(k1) || 0) < gap || now - (COOL.get(k2) || 0) < same) return false;
    const mg = await M.findOne({ _id: hit.id }); if (!mg || !allows(g, mg)) return false; COOL.set(k1, now); COOL.set(k2, now);
    const card = await cardOf(mg, c.gtmpl, c.gbtns); await sendCard(m.chat.id, mg, card, { reply_to_message_id: m.message_id, allow_sending_without_reply: true, ...(mg.age >= 18 ? { has_spoiler: true } : {}) }).catch(e => console.error("guruh javobi:", e.message)); return true;
  }

  // ---------- admin: kanallar va uslub sozlamalari ----------
  const KS = new Map(), TTLS = [0, 1, 6, 24, 47], RM = ["yo'q", "shu manganing eskisi", "kanaldagi oldingi post"];
  const sample = async () => { const l = await M.find({ cover: { $ne: "" } }).toArray(); return l.filter(x => !(x.age >= 18)).pop() || l.pop() || { _id: 0, title: "Namuna manga", type: "Manhwa", chapters: [], cover: "" }; };
  async function main(id, mid) {
    const c = await cfg();
    const txt = `📡 <b>Post sozlamalari</b>\n\nKanal yoki guruhlar bo'limini tanlang.\n\n⏱ Post kutish: ${c.delay} soniya`;
    return show(id, mid, txt, [[B(`📡 Kanallar (${c.list.length})`, "k:cl"), B(`👥 Guruhlar (${c.grps.length})`, "k:g")], [B("✏️ Uslub", "k:style"), B("👁 Namuna", "k:prev:ch")], [B("⏱ Kutish vaqti", "k:delay"), B("⬅️ Menyu", "m:home")]]);
  }
  const itemBtn = (x, d) => B(`${x.on === false ? "⏸" : "✅"} ${x.title || x.id}`.slice(0, 40), d);
  async function chanList(id, mid) {
    const c = await cfg();
    return show(id, mid, `📡 <b>Kanallar</b>\n\n${c.list.length ? "Sozlash uchun kanalni tanlang." : "Hali kanal qo'shilmagan."}\nBotni kanalga <b>admin</b> qilib, «Xabar yuborish» huquqini bering.`, [...pairs(c.list.map((x, i) => itemBtn(x, "k:c:" + i))), [B("➕ Kanal qo'shish", "k:add")], [B("⬅️ Orqaga", "k:main")]]);
  }
  async function grpList(id, mid) {
    const c = await cfg();
    return show(id, mid, `👥 <b>Guruhlar</b>\n\n${c.grps.length ? "Sozlash uchun guruhni tanlang." : "Hali guruh yo'q."}\nQo'shish: botni guruhga admin qiling va guruhda <code>/guruh_yoq</code> yozing (faqat siz).`, [...pairs(c.grps.map((x, i) => itemBtn(x, "k:gc:" + i))), [B("⬅️ Orqaga", "k:main")]]);
  }
  async function grpScreen(id, mid, i) {
    const c = await cfg(), x = c.grps[i]; if (!x) return grpList(id, mid);
    return show(id, mid, `👥 <b>${esc(x.title || x.id)}</b>\n<code>${x.id}</code>\n\nBelgilangan (✅) turdagi asar nomi yozilsa, bot javob beradi. Javob chiqishi uchun asarning turi ham, «Oddiy» yoki «18+» ham yoniq bo'lishi kerak.`, [
      [B(x.on === false ? "⏸ O'chirilgan" : "✅ Yoqilgan", `k:gt:${i}:on`)], ...filterRows(x, `k:gt:${i}`), [B("🧪 Sinov posti", `k:gtest:${i}`), B("🗑 Olib tashlash", `k:grm:${i}`)], [B("⬅️ Guruhlar", "k:g")]]);
  }
  async function show(id, mid, text, rows) { const body = { chat_id: id, text, parse_mode: "HTML", link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: rows } }; if (mid) { try { return await tg("editMessageText", { ...body, message_id: mid }); } catch (e) { if (/not modified/i.test(e.message)) return; } } return tg("sendMessage", body); }
  async function chanScreen(id, mid, i) {
    const c = await cfg(), x = c.list[i]; if (!x) return chanList(id, mid);
    return show(id, mid, `📡 <b>${esc(x.title || x.id)}</b>\n${x.user ? "@" + esc(x.user) : "<code>" + x.id + "</code>"}\n\n♻️ Eskisini o'chirish: <b>${RM[x.replace || 0]}</b>\n⏱ Avto o'chirish: <b>${x.ttl ? x.ttl + " soatdan keyin" : "yo'q"}</b> (Telegram faqat 48 soatgacha o'chirishga ruxsat beradi)\n🎓 Tarjimon boblari: <b>${x.trs ? "ha" : "yo'q"}</b>\n\nKanalga faqat belgilangan (✅) turlar boradi: asarning turi ham, «Oddiy» yoki «18+» ham yoniq bo'lishi kerak.`, [
      [B(x.on ? "✅ Yoqilgan" : "⏸ O'chirilgan", `k:t:${i}:on`)], [B("♻️ Eskisi: " + RM[x.replace || 0], `k:t:${i}:rp`)], [B("⏱ Avto o'chirish: " + (x.ttl ? x.ttl + " soat" : "yo'q"), `k:t:${i}:ttl`)],
      ...filterRows(x, `k:t:${i}`), [B((x.trs ? "✅" : "❌") + " Tarjimon boblari", `k:t:${i}:trs`)], [B("🧪 Sinov posti", `k:test:${i}`), B("🗑 Olib tashlash", `k:rm:${i}`)], [B("⬅️ Kanallar", "k:cl")]]);
  }
  async function addChannel(id, m, text) {
    const o = m.forward_origin && m.forward_origin.type == "channel" ? m.forward_origin.chat : m.forward_from_chat, ref = o ? o.id : (/^(-100\d+|@\w{4,})$/.test(text.trim()) ? text.trim() : null);
    if (!ref) return say(id, "Kanaldan biror xabarni uzating yoki @username / -100... ID yuboring.");
    let chat; try { chat = await tg("getChat", { chat_id: ref }); } catch (e) { return say(id, "Kanal topilmadi: " + esc(e.message)); }
    if (chat.type != "channel") return say(id, "Bu kanal emas. Guruh uchun guruhning o'zida /guruh_yoq yozing.");
    let cm; try { cm = await tg("getChatMember", { chat_id: chat.id, user_id: (await me()).id }); } catch (e) { return say(id, "Botni kanalga admin qilib qo'shing, keyin qayta urinib ko'ring."); }
    if (!(cm.status == "administrator" || cm.status == "creator") || cm.can_post_messages === false) return say(id, "Bot kanalda admin emas yoki «Xabar yuborish» huquqi yo'q. Huquq berib, qayta yuboring.");
    const c = await cfg(); if (c.list.some(x => x.id == chat.id)) return say(id, "Bu kanal allaqachon qo'shilgan.");
    c.list.push({ id: chat.id, title: chat.title || "", user: chat.username || "", on: true, replace: 0, ttl: 0, trs: true, ord: true, adult: true, manga: true, manhwa: true, manhua: true, novel: true }); await save(); KS.delete(id);
    await say(id, `✅ <b>${esc(chat.title)}</b> qo'shildi. Sozlamalarini o'zgartirish uchun «📡 Kanallar» ga kiring.`); return main(id);
  }
  const STYLE = { tmpl: ["Kanal posti", "tmpl"], gtmpl: ["Guruh javobi", "gtmpl"], rtmpl: ["O'qish posti (bot)", "rtmpl"], btns: ["Kanal tugmalari", "btns"], gbtns: ["Guruh tugmalari", "gbtns"], rbtns: ["O'qish tugmalari", "rbtns"], links: ["Havolalar", "links"] };
  const HELP = `O'zgaruvchilar: <code>{title} {type} {range} {event} {count} {genres} {desc} {channel} {download} {web} {app} {bot} {progress}</code>\nHTML: &lt;b&gt;, &lt;i&gt;, &lt;a href=""&gt;, &lt;blockquote&gt;`;
  async function previewTo(id, which) {
    const c = await cfg(), mg = await sample(), tpl = which == "gr" ? c.gtmpl : which == "rd" ? c.rtmpl : c.tmpl, btns = which == "gr" ? c.gbtns : which == "rd" ? c.rbtns : c.btns;
    const card = await cardOf(mg, tpl, btns, which == "ch" ? { range: "138-271", event: "Yangi Manga qo'shildi" } : which == "rd" ? { progress: "\n\n📍 Siz <b>12-bobda</b> to'xtagansiz" } : {}); return sendCard(id, mg, card);
  }
  async function onCb(id, mid, d) {
    const c = await cfg(), [, a, b, e] = d.split(":");
    if (a == "main") { KS.delete(id); return main(id, mid); }
    if (a == "add") { KS.set(id, { k: "add" }); return say(id, "➕ Kanalga botni <b>admin</b> qiling, so'ng kanaldan biror xabarni shu yerga <b>uzating</b> (forward) yoki @username yuboring."); }
    if (a == "c") return chanScreen(id, mid, +b);
    if (a == "t") { const x = c.list[+b]; if (!x) return; if (e == "on") x.on = !x.on; if (e == "rp") x.replace = ((x.replace || 0) + 1) % 3; if (e == "ttl") x.ttl = TTLS[(TTLS.indexOf(x.ttl || 0) + 1) % TTLS.length]; if (e == "trs") x.trs = !x.trs; flip(x, e); await save(); return chanScreen(id, mid, +b); }
    if (a == "test") { const x = c.list[+b]; if (!x) return; try { const mg = await sample(), card = await cardOf(mg, c.tmpl, c.btns, { range: "1", event: "Sinov posti" }); await sendCard(x.id, mg, card); return say(id, "✅ Sinov posti yuborildi."); } catch (er) { return say(id, "⚠️ Yuborib bo'lmadi: " + esc(er.message)); } }
    if (a == "rm") return show(id, mid, "Kanalni ro'yxatdan olib tashlaysizmi? (Kanaldagi postlar o'chmaydi)", [[B("🗑 Ha", `k:rmok:${b}`), B("Yo'q", `k:c:${b}`)]]);
    if (a == "rmok") { c.list.splice(+b, 1); await save(); return chanList(id, mid); }
    if (a == "cl") { KS.delete(id); return chanList(id, mid); }
    if (a == "g") return grpList(id, mid);
    if (a == "gc") return grpScreen(id, mid, +b);
    if (a == "gt") { const x = c.grps[+b]; if (!x) return grpList(id, mid); if (e == "on") x.on = x.on === false; flip(x, e); await save(); return grpScreen(id, mid, +b); }
    if (a == "gtest") { const x = c.grps[+b]; if (!x) return; try { const mg = await sample(), card = await cardOf(mg, c.gtmpl, c.gbtns); await sendCard(x.id, mg, card); return say(id, "✅ Sinov posti yuborildi."); } catch (er) { return say(id, "⚠️ Yuborib bo'lmadi: " + esc(er.message)); } }
    if (a == "grm") return show(id, mid, "Guruhni ro'yxatdan olib tashlaysizmi?", [[B("🗑 Ha", `k:grmok:${b}`), B("Yo'q", `k:gc:${b}`)]]);
    if (a == "grmok") { c.grps.splice(+b, 1); await save(); return grpList(id, mid); }
    if (a == "style") return show(id, mid, "✏️ <b>Post uslubi</b>\nQaysi birini tahrirlaysiz?", [[B("📣 Kanal posti", "k:e:tmpl"), B("🔘 Kanal tugmalari", "k:e:btns")], [B("👥 Guruh javobi", "k:e:gtmpl"), B("🔘 Guruh tugmalari", "k:e:gbtns")], [B("📖 O'qish posti", "k:e:rtmpl"), B("🔘 O'qish tugmalari", "k:e:rbtns")], [B("🔗 Havolalar", "k:e:links"), B("♻️ Standart", "k:def")], [B("⬅️ Orqaga", "k:main")]]);
    if (a == "def") { Object.assign(c, { tmpl: T_CH, gtmpl: T_GR, rtmpl: T_RD, btns: BT_CH, gbtns: BT_CH, rbtns: BT_RD }); await save(); return say(id, "♻️ Uslub standart holatga qaytdi."); }
    if (a == "e") { const cur = b == "links" ? Object.entries(c.links).map(([k, v]) => `${k} | ${v}`).join("\n") : c[b]; KS.set(id, { k: b }); return say(id, `✏️ <b>${STYLE[b][0]}</b>\nHozirgi:\n<pre>${esc(cur)}</pre>\n${/btns$/.test(b) ? "Format: <code>Matn | https://havola</code>, bir qatorda bir nechta tugma uchun <code>||</code>. {web} {app} {bot} {download} ishlatish mumkin." : b == "links" ? "Format: <code>kalit | qiymat</code> (reader, site, dl, channel, mini)" : HELP}\n\nYangi variantni yuboring. Bekor: /cancel`); }
    if (a == "prev") { try { await previewTo(id, b || "ch"); } catch (er) { await say(id, "Ko'rsatib bo'lmadi: " + esc(er.message)); } return; }
    if (a == "delay") { KS.set(id, { k: "delay" }); return say(id, `⏱ Oxirgi bobdan keyin necha soniya kutilsin? (hozir ${c.delay}). Ketma-ket yuklangan boblar bitta postga birlashadi. 0–600 oralig'ida son yuboring.`); }
  }

  async function handle(u) {
    const q = u.callback_query;
    if (q) { const d = q.data || ""; if (!d.startsWith("k:")) return false; tg("answerCallbackQuery", { callback_query_id: q.id }).catch(() => {}); const id = q.message && q.message.chat.id; if (!id || !ADMINS.has(String(q.from.id))) return true; await onCb(id, q.message.message_id, d).catch(e => say(id, "Xato: " + esc(e.message))); return true; }
    const m = u.message; if (!m || !m.from) return false; const text = (m.text || "").trim();
    if (m.chat.type == "group" || m.chat.type == "supergroup") {
      const gc = /^\/guruh_(yoq|ochir)(@\w+)?$/i.exec(text);
      if (gc) { if (!ADMINS.has(String(m.from.id))) return true; const c = await cfg(), i = c.grps.findIndex(x => x.id == m.chat.id); if (gc[1].toLowerCase() == "yoq") { if (i < 0) c.grps.push({ id: m.chat.id, title: m.chat.title || "", on: true, ord: true, adult: true, manga: true, manhwa: true, manhua: true, novel: true }); } else if (i >= 0) c.grps.splice(i, 1); await save(); await tg("sendMessage", { chat_id: m.chat.id, text: gc[1].toLowerCase() == "yoq" ? "✅ Bot bu guruhda manga nomlariga javob beradi." : "⏸ Bot bu guruhda javob bermaydi." }).catch(() => {}); return true; }
      return groupMsg(m).catch(e => (console.error("groupMsg:", e.message), false));
    }
    if (m.chat.type != "private" || !ADMINS.has(String(m.from.id))) return false; const id = m.chat.id;
    if (/^\/kanal(@\w+)?$/i.test(text)) { KS.delete(id); await main(id); return true; }
    const st = KS.get(id); if (!st) return false;
    if (/^\/cancel/i.test(text)) { KS.delete(id); await say(id, "Bekor qilindi."); return true; }
    if (text.startsWith("/")) { KS.delete(id); return false; }
    const c = await cfg();
    if (st.k == "add") { await addChannel(id, m, text); return true; }
    if (!text) return false;
    if (st.k == "delay") { const n = Math.round(+text); if (!(n >= 0 && n <= 600)) { await say(id, "0 dan 600 gacha son yuboring."); return true; } c.delay = n; await save(); KS.delete(id); await say(id, `✅ Kutish vaqti: ${n} soniya.`); return true; }
    if (st.k == "links") { const nl = { ...c.links }; for (const line of text.split("\n")) { const i = line.indexOf("|"); if (i < 0) continue; const k = line.slice(0, i).trim(), v = line.slice(i + 1).trim(); if (k in nl) nl[k] = v; } c.links = nl; await save(); KS.delete(id); await say(id, "✅ Havolalar saqlandi."); return true; }
    if (STYLE[st.k]) {
      const old = c[st.k]; c[st.k] = text; try { await previewTo(id, st.k.startsWith("g") ? "gr" : st.k.startsWith("r") ? "rd" : "ch"); } catch (e) { c[st.k] = old; await say(id, "⚠️ Telegram bu matnni qabul qilmadi (HTML xato bo'lishi mumkin): " + esc(e.message) + "\nQaytadan yuboring yoki /cancel."); return true; }
      await save(); KS.delete(id); await say(id, "✅ Saqlandi. Yuqoridagi xabar yangi ko'rinish."); return true;
    }
    return false;
  }
  return { handle, onChapter, cardOf, sendCard, refreshApi, readerPost, isReadPayload, cfg, urls, BTN, _t: { flush, sweep, findMention, norm, PEND, kbOf, render } };
};
