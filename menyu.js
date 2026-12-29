// menyu.js — botning asosiy menyusi (/start), profil, tarjimonlar uchun manga yuklash, adminlar uchun bildirishnoma yuborish va nazorat.
// bot.js dan ulanadi: require("./menyu")({...}).handle(update)
const crypto = require("crypto");

module.exports = function (X) {
  const { tg, say, esc, ADMINS, C, db, M, P, sharp, dl, up, bz, slug, reset, beginUpload, uploader, isTr, accOf, getPolicy, loader, kanal } = X;
  const TU = db.collection("tgusers"), ACC = db.collection("acc");
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const B = (t, d) => ({ text: t, callback_data: d }), U = (t, u) => ({ text: t, url: u });
  const TYPES = ["Manga", "Manhwa", "Manhua", "Novella"], MAX_OWN = +process.env.MAX_OWN_MANGA || 10;
  const fd = t => { const d = new Date(t + 5 * 36e5); return `${String(d.getUTCDate()).padStart(2, "0")}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.${d.getUTCFullYear()}`; };
  const isHttp = u => /^https?:\/\/[^\s]+\.[^\s]+$/i.test(u);
  const tellAdmins = async (text, kb) => { for (const a of ADMINS) await tg("sendMessage", { chat_id: a, text, parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...(kb ? { reply_markup: { inline_keyboard: kb } } : {}) }).catch(() => {}); };

  // ---------- sozlamalar (admin tahrirlaydi) ----------
  const menuCfg = async () => { const d = await C.findOne({ _id: "menu" }); return { links: [], photo: "", text: "", ...(d || {}) }; };
  const saveMenu = patch => C.updateOne({ _id: "menu" }, { $set: patch }, { upsert: true });
  const coinCfg = async () => { const d = await C.findOne({ _id: "coin" }); return { tr: 1000, share: 70, ...((d && d.v) || {}) }; };
  const links = async () => { const c = await menuCfg(); if (c.links && c.links.length) return c.links; const l = []; if (process.env.SITE_URL) l.push({ t: "🌐 Sayt", u: process.env.SITE_URL }); if (process.env.APP_URL) l.push({ t: "📱 Ilova", u: process.env.APP_URL }); if (process.env.CHANNEL_URL) l.push({ t: "📢 Kanal", u: process.env.CHANNEL_URL }); return l; };

  // ---------- bosh menyu ----------
  async function homeKb(uid) {
    const adm = ADMINS.has(String(uid)), up_ = await uploader(uid), L = (await links()).filter(x => isHttp(x.u)), rows = [];
    for (let i = 0; i < L.length; i += 3) rows.push(L.slice(i, i + 3).map(x => U(x.t, x.u)));
    rows.push([B("👤 Profilim", "m:me"), up_ ? B("📤 Manga yuklash", "m:up") : B("🎓 Tarjimon bo'lish", "m:become")]);
    if (await X.tarjimaAccess(uid)) rows.push([B("🌐 Tarjima", "m:tr")]);
    if (adm) { rows.push([B("📣 Bildirishnoma", "m:bc"), B("📡 Kanallar", "k:main")]); rows.push([B("🖼 Menyu sozlash", "m:cfg")]); }
    return rows;
  }
  async function sendHome(id, from, hint) {
    const adm = ADMINS.has(String(from.id)), name = [from.first_name, from.last_name].filter(Boolean).join(" ") || from.username || "do'st", cc = await coinCfg(), mc = await menuCfg();
    await TU.updateOne({ _id: id }, { $set: { name, username: from.username || "", blocked: false, seen: Date.now() }, $setOnInsert: { first: Date.now() } }, { upsert: true });
    let text = (mc.text ? mc.text.replace(/\{name\}/g, esc(name)) : `✨ <b>AniManxwa</b> botiga xush kelibsiz, <b>${esc(name)}</b>!\n\n📚 Manga, manhwa va manhualar <b>o'zbek tilida</b>, yangi boblar muntazam chiqadi\n🪙 Har soatda bepul tangalar yig'iladi\n🎓 <b>Tarjimon bo'ling</b>: o'z asaringizni yuklang va VIP boblardan <b>${cc.share}%</b> daromad oling\n\nPastdagi tugmalardan foydalaning 👇`);
    if (adm) text += "\n\n🛠 <i>Admin: manga havolasini yuborsangiz, bob yuklash boshlanadi.</i>";
    if (hint) text = hint + "\n\n" + text;
    const kb = await homeKb(from.id), body = { chat_id: id, parse_mode: "HTML", reply_markup: { inline_keyboard: kb } };
    if (mc.photo && text.length <= 1000) return tg("sendPhoto", { ...body, photo: mc.photo, caption: text }).catch(() => tg("sendMessage", { ...body, text }));
    return tg("sendMessage", { ...body, text, link_preview_options: { is_disabled: true } });
  }
  async function profile(id, from) {
    const a = await accOf(from.id), cc = await coinCfg(), L = (await links()).filter(x => isHttp(x.u));
    if (!a) return say(id, "👤 <b>Profil</b>\n\nSiz hali ilovada <b>Telegram orqali</b> kirmagansiz. Ilovada «Telegram orqali kirish» tugmasini bosing, bot tasdiqlaydi va profilingiz shu yerda ko'rinadi.", L.length ? [L.slice(0, 3).map(x => U(x.t, x.u))] : undefined);
    const own = await M.countDocuments({ owner: a._id }), trOn = isTr(a), days = trOn ? Math.max(1, Math.ceil((a.tr.until - Date.now()) / 864e5)) : 0;
    return say(id, `👤 <b>${esc(a.name || "Foydalanuvchi")}</b>${a.username ? " (@" + esc(a.username) + ")" : ""}\n\n🎓 Tarjimon: ${a.trban ? "🚫 bloklangan" : trOn ? `✅ faol (${fd(a.tr.until)} gacha, ${days} kun)` : a.tr ? "⌛ muddati tugagan" : "yo'q"}${own ? `\n📚 Mangalaringiz: <b>${own}</b> ta` : ""}${trOn ? "" : `\n\nTarjimon bo'lish: ${cc.tr} tanga / 30 kun`}`, [trOn ? [B("📤 Manga yuklash", "m:up")] : [B("🎓 Tarjimon bo'lish", "m:become")]]);
  }
  const become = async id => { const cc = await coinCfg(); return say(id, `🎓 <b>Tarjimon bo'lish</b>\n\n1️⃣ Ilovada «Telegram orqali kirish» ni bosing (shu bot tasdiqlaydi)\n2️⃣ Ilovadagi tanga bo'limidan «Tarjimon» tarifini oling: <b>${cc.tr} tanga / 30 kun</b>\n3️⃣ Bu yerga qaytib «📤 Manga yuklash» ni bosing\n\nTarjimon sifatida:\n✅ o'z mangangizni yaratib, bob yuklaysiz\n✅ VIP boblardan <b>${cc.share}%</b> tangalar sizga tushadi`, [[B("⬅️ Menyu", "m:home")]]); };

  // ---------- tarjimon: manga tanlash / yangi manga ----------
  const NM = new Map(); // yangi manga yaratish bosqichlari
  async function uploadMenu(id, from) {
    const w = await uploader(from.id);
    if (!w) return become(id);
    if (w.admin) return say(id, "📤 Manga havolasini yuboring (saytdagi manga manzili), keyin bob raqamini kiriting.");
    const list = await M.find({ owner: w.sub }, { projection: { title: 1, type: 1 } }).toArray();
    return say(id, list.length ? "📤 <b>Qaysi mangaga bob yuklaysiz?</b>" : "📤 Sizda hali manga yo'q. Avval yangi manga yarating:", [...list.slice(0, 20).map(m => [B(`${m.type} · ${m.title}`.slice(0, 58), "m:u:" + m._id)]), [B("➕ Yangi manga yaratish", "m:new")], [B("⬅️ Menyu", "m:home")]]);
  }
  async function nmStep(id, st, text, m) { // text yoki photo qabul qiladi
    const d = st.d;
    if (st.step == "title") {
      const t = text.replace(/\s+/g, " ").trim().slice(0, 120); if (t.length < 2) return say(id, "Nomi kamida 2 harf bo'lsin.");
      const all = await M.find({}, { projection: { title: 1 } }).toArray(); if (all.some(x => slug(x.title) == slug(t))) return say(id, "Bunday nomli manga allaqachon bor. Boshqa nom yozing.");
      d.title = t; st.step = "type"; return say(id, "2/5 Turini tanlang:", [TYPES.map(x => B(x, "m:t:" + x)), [B("✖️ Bekor", "m:nc")]]);
    }
    if (st.step == "desc") { d.desc = text.slice(0, 4000); st.step = "cover"; return say(id, "4/5 Muqova rasmini yuboring (rasm sifatida).", [[B("✖️ Bekor", "m:nc")]]); }
    if (st.step == "cover") {
      const f = m.photo ? m.photo[m.photo.length - 1].file_id : (m.document && /^image\//.test(m.document.mime_type || "") ? m.document.file_id : null);
      if (!f) return say(id, "Muqova uchun rasm yuboring.");
      try { const webp = await sharp(await dl(f), { failOn: "none" }).rotate().resize({ width: 640, withoutEnlargement: true }).webp({ quality: 88 }).toBuffer(); d.cover = await up(webp, await bz()); }
      catch (e) { return say(id, "Rasmni saqlab bo'lmadi: " + esc(e.message)); }
      st.step = "genres"; return say(id, "5/5 Janrlarni vergul bilan yozing (masalan: Jangari, Fantastika):", [[B("⏭ O'tkazib yuborish", "m:sg")], [B("✖️ Bekor", "m:nc")]]);
    }
    if (st.step == "genres") { d.genres = text.split(/[,;\n]/).map(x => x.trim().slice(0, 30)).filter(Boolean).slice(0, 6); return nmCreate(id, st); }
  }
  async function nmCreate(id, st) {
    const w = await uploader(st.uid); NM.delete(id); if (!w || w.admin) return say(id, "Ruxsat yo'q.");
    if (await M.countDocuments({ owner: w.sub }) >= MAX_OWN) return say(id, `Eng ko'pi ${MAX_OWN} ta manga yaratish mumkin.`);
    const d = st.d, mid = (await C.findOneAndUpdate({ _id: "mid" }, { $inc: { n: 1 } }, { upsert: true, returnDocument: "after" })).n;
    const mg = { _id: mid, age: 0, title: d.title, desc: d.desc || "", author: (w.a && w.a.name) || "", studio: "", year: new Date().getFullYear(), type: d.type, status: "Ongoing", pay: "Bepul", vols: 0, seasons: 0, genres: d.genres || [], tags: [], cover: d.cover || "", reads: 0, chapters: [], at: Date.now(), owner: w.sub, by: "bot" };
    await M.insertOne(mg);
    await say(id, `✅ <b>${esc(mg.title)}</b> yaratildi. Endi bob yuklashni boshlaymiz.`);
    tellAdmins(`🆕 <b>${esc((w.a && w.a.name) || w.sub)}</b> (${w.sub}) yangi manga yaratdi:\n${esc(mg.type)} · <b>${esc(mg.title)}</b> (#${mid})`, [[B("🗑 Mangani o'chirish", "mod:del:" + mid), B("🚫 Tarjimonni bloklash", "mod:ban:" + w.sub)]]);
    return beginUpload(id, mg, w.sub);
  }

  // ---------- bildirishnoma (admin) ----------
  const BC = new Map(), MS = new Map();
  const bcKb = btns => btns.length ? { inline_keyboard: btns.map(b => [U(b[0], b[1])]) } : undefined;
  async function audience(kind) {
    if (kind == "adm") return [...ADMINS];
    const blocked = new Set((await TU.find({ blocked: true }, { projection: { _id: 1 } }).toArray()).map(x => x._id)); let ids = [];
    if (kind == "all") ids = (await TU.find({}, { projection: { _id: 1 } }).toArray()).map(x => x._id);
    else { const q = kind == "trn" ? { tg: { $exists: true }, "tr.until": { $gt: Date.now() } } : { tg: { $exists: true } }; ids = (await ACC.find(q, { projection: { tg: 1 } }).toArray()).map(x => x.tg); }
    return [...new Set(ids)].filter(x => !blocked.has(x));
  }
  const bar = (a, b) => "█".repeat(Math.round(10 * a / Math.max(1, b))) + "░".repeat(10 - Math.round(10 * a / Math.max(1, b)));
  async function bcRun(job) {
    const key = "bc:" + job._id; let lt = 0;
    const show = async (fin) => { const t = Date.now(); if (!fin && t - lt < 3000) return; lt = t; const txt = `📣 Yuborilmoqda: ${job.i}/${job.ids.length}\n${bar(job.i, job.ids.length)}\n✅ ${job.ok} · 🚫 bloklagan ${job.blocked} · ⚠️ xato ${job.fail}`; if (!job.pm) { const r = await tg("sendMessage", { chat_id: job.admin, text: txt, reply_markup: { inline_keyboard: [[B("⛔ To'xtatish", "m:bstop:" + job._id)]] } }).catch(() => null); job.pm = r && r.message_id; } else tg("editMessageText", { chat_id: job.admin, message_id: job.pm, text: txt, ...(fin ? {} : { reply_markup: { inline_keyboard: [[B("⛔ To'xtatish", "m:bstop:" + job._id)]] } }) }).catch(() => {}); };
    for (; job.i < job.ids.length; job.i++) {
      if (BC.get("stop:" + job._id)) break; const to = job.ids[job.i];
      try { await tg("copyMessage", { chat_id: to, from_chat_id: job.src.chat, message_id: job.src.mid, ...(job.btns.length ? { reply_markup: bcKb(job.btns) } : {}) }); job.ok++; }
      catch (e) {
        const ra = /retry after (\d+)/i.exec(e.message); if (ra) { await sleep((+ra[1] + 1) * 1000); job.i--; continue; }
        if (/blocked|deactivated|chat not found|kicked|forbidden/i.test(e.message)) { job.blocked++; TU.updateOne({ _id: to }, { $set: { blocked: true } }).catch(() => {}); } else job.fail++;
      }
      if (job.i % 20 == 0) C.updateOne({ _id: key }, { $set: { i: job.i, ok: job.ok, blocked: job.blocked, fail: job.fail } }).catch(() => {});
      await show(false); await sleep(+process.env.BC_DELAY_MS || 45);
    }
    const stopped = BC.get("stop:" + job._id); BC.delete("stop:" + job._id); await C.deleteOne({ _id: key }).catch(() => {});
    await show(true); return say(job.admin, `${stopped ? "⛔ To'xtatildi" : "✅ Bildirishnoma yuborildi"}: ${job.ok} ta qabul qildi, ${job.blocked} ta botni bloklagan, ${job.fail} ta xato.`);
  }
  const bcAsk = id => say(id, "📣 <b>Bildirishnoma</b>\nKimlarga yuboramiz?", [[B("👥 Hamma uchun", "m:bcw:all"), B("🛡 Adminlar uchun", "m:bcw:adm")], [B("🪙 Tanga berish", "tg:start")], [B("✖️ Bekor", "m:bx")]]);
  async function bcPreview(id, st) {
    await tg("copyMessage", { chat_id: id, from_chat_id: st.src.chat, message_id: st.src.mid, ...(st.btns.length ? { reply_markup: bcKb(st.btns) } : {}) }).catch(e => say(id, "Ko'rinishni ko'rsatib bo'lmadi: " + esc(e.message)));
    const n = { adm: "adminlarga", all: "hammaga", reg: "ro'yxatdan o'tganlarga", trn: "tarjimonlarga" }[st.aud], ids = await audience(st.aud); st.n = ids.length;
    return say(id, `☝️ Shu xabar <b>${n}</b> (${ids.length} kishi) yuboriladi${st.btns.length ? `, ${st.btns.length} ta tugma bilan` : ""}.`, [[B("✅ Yuborish", "m:bs"), B("✖️ Bekor", "m:bx")]]);
  }

  // ---------- nazorat ----------
  async function modCb(id, d) {
    const [, act, arg] = d.split(":");
    if (act == "ban" || act == "unban") { await ACC.updateOne({ _id: arg }, { $set: { trban: act == "ban" } }); return say(id, act == "ban" ? `🚫 ${esc(arg)} tarjimonlikdan bloklandi (yuklash va tarjima yopildi).` : `✅ ${esc(arg)} blokdan chiqarildi.`, [[B(act == "ban" ? "↩️ Blokdan chiqarish" : "🚫 Bloklash", "mod:" + (act == "ban" ? "unban:" : "ban:") + arg)]]); }
    if (act == "del") return say(id, `Mangani (#${esc(arg)}) hamma boblari bilan o'chirasizmi?`, [[B("🗑 Ha, o'chirish", "mod:delok:" + arg), B("Yo'q", "m:home")]]);
    if (act == "delok") { const mid = +arg; await M.deleteOne({ _id: mid }); await P.deleteMany({ mid }); return say(id, `🗑 #${mid} o'chirildi.`); }
  }

  // ---------- asosiy kirish ----------
  async function handle(u) {
    const q = u.callback_query;
    if (q) {
      const d = q.data || ""; if (!/^(m:|mod:)/.test(d)) return false;
      tg("answerCallbackQuery", { callback_query_id: q.id }).catch(() => {});
      const id = q.message && q.message.chat.id, from = q.from; if (!id) return true; const adm = ADMINS.has(String(from.id));
      if (d.startsWith("mod:")) { if (adm) await modCb(id, d); return true; }
      if (d == "m:home") { await sendHome(id, from); return true; }
      if (d == "m:me") { const done = await loader(id); try { await profile(id, from); } finally { await done(); } return true; }
      if (d == "m:become") { await become(id); return true; }
      if (d == "m:up") { const done = await loader(id); try { await uploadMenu(id, from); } finally { await done(); } return true; }
      if (d == "m:tr") { if (adm || await X.tarjimaAccess(from.id)) await X.tarjima().menu(id); else say(id, await X.tarjimaDenied(from.id)); return true; }
      if (d.startsWith("m:u:")) { const w = await uploader(from.id); const mg = w && !w.admin ? await M.findOne({ _id: +d.slice(4) }) : null; if (!mg || mg.owner !== w.sub) { await say(id, "Bu manga sizniki emas."); return true; } await beginUpload(id, mg, w.sub); return true; }
      if (d == "m:new") { const w = await uploader(from.id); if (!w || w.admin) { await uploadMenu(id, from); return true; } if (await M.countDocuments({ owner: w.sub }) >= MAX_OWN) { await say(id, `Eng ko'pi ${MAX_OWN} ta manga yaratish mumkin.`); return true; } NM.set(id, { step: "title", d: {}, uid: from.id }); await say(id, "➕ <b>Yangi manga</b>\n1/5 Manga nomini yozing:", [[B("✖️ Bekor", "m:nc")]]); return true; }
      const nm = NM.get(id);
      if (d == "m:nc") { NM.delete(id); await say(id, "Bekor qilindi."); return true; }
      if (d.startsWith("m:t:") && nm && nm.step == "type") { const t = d.slice(4); if (TYPES.includes(t)) { nm.d.type = t; nm.step = "desc"; await say(id, "3/5 Qisqacha tavsif yozing:", [[B("⏭ O'tkazib yuborish", "m:sd")], [B("✖️ Bekor", "m:nc")]]); } return true; }
      if (d == "m:sd" && nm && nm.step == "desc") { nm.step = "cover"; await say(id, "4/5 Muqova rasmini yuboring (rasm sifatida).", [[B("✖️ Bekor", "m:nc")]]); return true; }
      if (d == "m:sg" && nm && nm.step == "genres") { await nmCreate(id, nm); return true; }
      if (!adm) return true;
      if (d == "m:bc") { await bcAsk(id); return true; }
      const bc = BC.get(id);
      if (d.startsWith("m:bcw:")) { BC.set(id, { step: "msg", adm: d.endsWith(":adm") }); await say(id, "Xabarni yuboring (matn, rasm, video... qanday bo'lsa shunday ketadi). Bekor: /cancel"); return true; }
      if (d == "m:bn" && bc && bc.step == "btn") { if (bc.adm) { bc.aud = "adm"; bc.step = "ok"; await bcPreview(id, bc); return true; } bc.step = "aud"; await audMenu(id); return true; }
      if (d.startsWith("m:ba:") && bc && bc.step == "aud") { bc.aud = d.slice(5); bc.step = "ok"; await bcPreview(id, bc); return true; }
      if (d == "m:bx") { BC.delete(id); await say(id, "Bekor qilindi."); return true; }
      if (d == "m:bs" && bc && bc.step == "ok") {
        BC.delete(id); const ids = await audience(bc.aud); if (!ids.length) { await say(id, "Yuboriladigan foydalanuvchi yo'q."); return true; }
        const job = { _id: crypto.randomBytes(4).toString("hex"), admin: id, src: bc.src, btns: bc.btns, ids, i: 0, ok: 0, blocked: 0, fail: 0 };
        await C.updateOne({ _id: "bc:" + job._id }, { $set: { admin: id, src: job.src, btns: job.btns, ids, i: 0, ok: 0, blocked: 0, fail: 0, at: Date.now() } }, { upsert: true }); bcRun(job).catch(e => console.error("bc:", e)); return true;
      }
      if (d.startsWith("m:bstop:")) { BC.set("stop:" + d.slice(8), true); return true; }
      if (d == "m:cfg") { await cfgMenu(id); return true; }
      if (d.startsWith("m:cf:")) {
        const k = d.slice(5);
        if (k == "view") { await sendHome(id, from); return true; }
        if (k == "reset") { await saveMenu({ links: [], photo: "", text: "" }); await say(id, "♻️ Menyu standart holatga qaytdi."); return true; }
        MS.set(id, k); await say(id, { links: "🔗 Havolalarni yuboring, har qatorda bittadan:\n<code>🌐 Sayt | https://zerion.uz</code>\n<code>📢 Kanal | https://t.me/kanal</code>\n(6 tagacha)", photo: "🖼 Start xabari uchun rasm yuboring.", loading: "⏳ «Yuklanmoqda» o'rniga ko'rsatiladigan <b>stikerni</b> yuboring. Ish tugashi bilan u o'zi o'chadi.", text: "✏️ Start matnini yuboring (HTML ruxsat: &lt;b&gt;, &lt;i&gt;). Foydalanuvchi ismi uchun <code>{name}</code> yozing. 1000 belgigacha." }[k] || "?"); return true;
      }
      return true;
    }
    const m = u.message; if (!m || m.chat.type !== "private" || !m.from) return false;
    const id = m.chat.id, text = (m.text || "").trim(), adm = ADMINS.has(String(m.from.id));
    const sm = /^\/start(?:@\w+)?(?:\s+(\S.*))?$/i.exec(text);
    if (sm && sm[1] && kanal.isReadPayload(sm[1])) { await TU.updateOne({ _id: id }, { $set: { name: [m.from.first_name, m.from.last_name].filter(Boolean).join(" ") || m.from.username || "", username: m.from.username || "", blocked: false, seen: Date.now() }, $setOnInsert: { first: Date.now() } }, { upsert: true }); await kanal.readerPost(id, m.from, sm[1]); return true; }
    if (sm) { if (sm[1] && /^(L_|Obuna_)/i.test(sm[1])) return false; NM.delete(id); BC.delete(id); MS.delete(id); if (adm) reset(id); await sendHome(id, m.from); return true; }
    if (/^\/(menu|yordam|help)(@\w+)?$/i.test(text)) { await sendHome(id, m.from); return true; }
    if (/^\/yuklash(@\w+)?$/i.test(text)) { await uploadMenu(id, m.from); return true; }
    if (/^\/cancel/i.test(text)) { const had = NM.has(id) || BC.has(id) || MS.has(id); NM.delete(id); BC.delete(id); MS.delete(id); if (had) { await say(id, "Bekor qilindi."); return true; } return false; }
    if (adm && /^\/xabar(@\w+)?$/i.test(text)) { await bcAsk(id); return true; }
    if (adm && /^\/menyu(@\w+)?$/i.test(text)) { await cfgMenu(id); return true; }
    if (text.startsWith("/")) return false;
    const nm = NM.get(id); if (nm && (nm.step == "title" || nm.step == "desc" || nm.step == "genres" || nm.step == "cover")) { if (nm.step != "cover" && !text) return true; await nmStep(id, nm, text, m); return true; }
    if (!adm) return false;
    const bc = BC.get(id);
    if (bc && bc.step == "msg") { bc.src = { chat: id, mid: m.message_id }; bc.btns = []; bc.step = "btn"; await say(id, "🔘 Xabar tagiga tugma qo'shasizmi? Har qatorda bittadan yozing:\n<code>Matn | https://havola</code>\n(6 tagacha). Tugmasiz yuborish uchun pastdagi tugmani bosing.", [[B("⏭ Tugmasiz", "m:bn")], [B("✖️ Bekor", "m:bx")]]); return true; }
    if (bc && bc.step == "btn") {
      const lines = text.split("\n").map(x => x.trim()).filter(Boolean).slice(0, 6), out = [];
      for (const l of lines) { const p = l.split("|").map(x => x.trim()); if (p.length < 2 || !p[0] || !isHttp(p[1])) { await say(id, `«${esc(l)}» noto'g'ri. Format: <code>Matn | https://havola</code>`); return true; } out.push([p[0].slice(0, 40), p[1]]); }
      bc.btns = out; if (bc.adm) { bc.aud = "adm"; bc.step = "ok"; await bcPreview(id, bc); return true; } bc.step = "aud"; await audMenu(id); return true;
    }
    const ms = MS.get(id);
    if (ms) {
      if (ms == "loading") { if (!m.sticker) { await say(id, "Stiker yuboring."); return true; } await saveMenu({ loading: m.sticker.file_id }); }
      else if (ms == "photo") { if (!m.photo) { await say(id, "Rasm yuboring."); return true; } await saveMenu({ photo: m.photo[m.photo.length - 1].file_id }); }
      else if (ms == "text") { if (!text || text.length > 1000) { await say(id, "Matn 1 dan 1000 belgigacha bo'lsin."); return true; } await saveMenu({ text }); }
      else if (ms == "links") { const l = text.split("\n").map(x => x.trim()).filter(Boolean).slice(0, 6).map(x => x.split("|").map(y => y.trim())); if (!l.length || l.some(p => p.length < 2 || !p[0] || !isHttp(p[1]))) { await say(id, "Format: <code>Matn | https://havola</code>, har qatorda bittadan."); return true; } await saveMenu({ links: l.map(p => ({ t: p[0].slice(0, 40), u: p[1] })) }); }
      MS.delete(id); await say(id, "✅ Saqlandi. Ko'rish uchun /start"); return true;
    }
    return false;
  }
  async function audMenu(id) {
    const [a, b, c] = await Promise.all([audience("all"), audience("reg"), audience("trn")]);
    return say(id, "👥 <b>Kimlarga yuboramiz?</b>", [[B(`Hammaga (${a.length})`, "m:ba:all")], [B(`Ro'yxatdan o'tganlar (${b.length})`, "m:ba:reg"), B(`Tarjimonlar (${c.length})`, "m:ba:trn")], [B("✖️ Bekor", "m:bx")]]);
  }
  async function cfgMenu(id) {
    const c = await menuCfg(), L = await links();
    return say(id, `🖼 <b>Start menyusi</b>\nHavolalar: ${L.length ? L.map(x => esc(x.t)).join(", ") : "yo'q"}\nRasm: ${c.photo ? "bor" : "yo'q"} · Matn: ${c.text ? "o'zgartirilgan" : "standart"} · Loading stikeri: ${c.loading ? "bor" : "yo'q"}`, [[B("🔗 Havolalar", "m:cf:links"), B("🖼 Rasm", "m:cf:photo")], [B("✏️ Matn", "m:cf:text"), B("👁 Ko'rish", "m:cf:view")], [B("⏳ Loading qo'shish", "m:cf:loading"), B("♻️ Standart", "m:cf:reset")]]);
  }
  // server qayta ishga tushsa, yarim qolgan bildirishnoma davom etadi
  setTimeout(async () => { try { for (const d of await C.find({ _id: { $regex: "^bc:" } }).toArray()) bcRun({ _id: d._id.slice(3), admin: d.admin, src: d.src, btns: d.btns || [], ids: d.ids, i: d.i || 0, ok: d.ok || 0, blocked: d.blocked || 0, fail: d.fail || 0 }).catch(() => {}); } catch (e) { console.error("bc restore:", e.message); } }, +process.env.RESTORE_DELAY_MS || 25000);
  const hint = async (id, from) => sendHome(id, from, "🤔 Buyruq tushunarsiz. Quyidagi menyudan foydalaning:");
  return { handle, hint, sendHome };
};
