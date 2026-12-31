// post.js — /post: shaxsiy yoki manga posti, tugmalar, avto o'chirish, vaqtga qo'yish.
const crypto = require("crypto");
module.exports = function ({ tg, say, esc, ADMINS, M, db, kanal }) {
  const JOBS = db.collection("posts"), DEL = db.collection("postdel"), S = new Map();
  const TZ = 5 * 36e5, MAXTTL = 47 * 3600;
  const B = (t, d) => ({ text: t, callback_data: d });
  const HTML = /<\/(b|strong|i|em|u|ins|s|strike|del|a|code|pre|blockquote|tg-spoiler|tg-emoji|span)>/i;
  const attr = s => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  // Telegramda qo'lda qilingan bezaklarni HTML teglarga aylantiradi (matnda qo'lda yozilgan teglar ham bo'lsa, ikkalasi ishlaydi)
  function toHtml(text, ents) {
    const tags = { bold: "b", italic: "i", underline: "u", strikethrough: "s", spoiler: "tg-spoiler", code: "code", pre: "pre", blockquote: "blockquote", expandable_blockquote: "blockquote" };
    const at = {}, put = (i, x) => (at[i] = at[i] || []).push(x);
    const list = (ents || []).filter(e => tags[e.type] || e.type == "text_link" || e.type == "custom_emoji").sort((a, b) => a.offset - b.offset || b.length - a.length);
    const open = e => e.type == "text_link" ? `<a href="${attr(e.url)}">` : e.type == "custom_emoji" ? `<tg-emoji emoji-id="${e.custom_emoji_id}">` : e.type == "expandable_blockquote" ? "<blockquote expandable>" : `<${tags[e.type]}>`;
    const close = e => e.type == "text_link" ? "</a>" : e.type == "custom_emoji" ? "</tg-emoji>" : `</${tags[e.type]}>`;
    for (const e of [...list].reverse()) put(e.offset + e.length, close(e));
    for (const e of list) put(e.offset, open(e));
    let out = ""; for (let i = 0; i <= text.length; i++) { if (at[i]) out += at[i].join(""); if (i < text.length) out += text[i]; }
    return out;
  }
  const METHOD = { photo: "sendPhoto", video: "sendVideo", animation: "sendAnimation", document: "sendDocument", audio: "sendAudio", voice: "sendVoice" };
  function capture(m) {
    const kind = m.animation ? "animation" : m.photo ? "photo" : ["video", "document", "audio", "voice"].find(k => m[k]) || (m.text ? "text" : "");
    if (!kind) return { kind: "copy", chat: m.chat.id, msg: m.message_id }; // stiker, so'rovnoma va h.k.
    const text = (kind == "text" ? m.text : m.caption) || "", ents = (kind == "text" ? m.entities : m.caption_entities) || [];
    const p = { kind, text, ents };
    if (HTML.test(text)) { p.text = toHtml(text, ents); p.html = true; p.ents = []; }
    if (kind == "text") p.lpo = m.link_preview_options || null;
    else { p.fid = kind == "photo" ? m.photo[m.photo.length - 1].file_id : m[kind].file_id; if (m.has_media_spoiler) p.spoiler = true; if (m.show_caption_above_media) p.above = true; }
    return p;
  }
  async function send(chat, d) {
    if (d.mid) {
      const mg = await M.findOne({ _id: d.mid }); if (!mg) throw Error("Manga topilmadi");
      const c = await kanal.cfg(), nums = (mg.chapters || []).map(x => x.num), range = nums.length ? (nums.length > 1 ? Math.min(...nums) + "-" : "") + Math.max(...nums) : "—";
      const card = await kanal.cardOf(mg, c.tmpl, c.btns, { range, event: "Mavjud boblar" });
      card.rows = [...card.rows, ...d.rows];
      return kanal.sendCard(chat, mg, card, mg.age >= 18 ? { has_spoiler: true } : {});
    }
    const p = d.post, kb = d.rows.length ? { reply_markup: { inline_keyboard: d.rows } } : {};
    if (p.kind == "copy") return tg("copyMessage", { chat_id: chat, from_chat_id: p.chat, message_id: p.msg, ...kb });
    if (p.kind == "text") return tg("sendMessage", { chat_id: chat, text: p.text, ...(p.html ? { parse_mode: "HTML" } : { entities: p.ents }), ...(p.lpo ? { link_preview_options: p.lpo } : {}), ...kb });
    return tg(METHOD[p.kind], { chat_id: chat, [p.kind]: p.fid, caption: p.text, ...(p.html ? { parse_mode: "HTML" } : { caption_entities: p.ents }), ...(p.spoiler ? { has_spoiler: true } : {}), ...(p.above ? { show_caption_above_media: true } : {}), ...kb });
  }

  const when = t => { const x = new Date(t + TZ), p = n => String(n).padStart(2, "0"); return `${p(x.getUTCDate())}.${p(x.getUTCMonth() + 1)}.${x.getUTCFullYear()} ${p(x.getUTCHours())}:${p(x.getUTCMinutes())}`; };
  const dur = s => !s ? "yo'q" : s % 86400 == 0 ? s / 86400 + " kun" : s % 3600 == 0 ? s / 3600 + " soat" : Math.round(s / 60) + " daqiqa";
  function parseTime(t) {
    const x = /^(?:(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?\s+)?(\d{1,2}):(\d{2})$/.exec(t.trim()); if (!x) return 0;
    const now = Date.now(), n = new Date(now + TZ), hasD = !!x[1], d = +(x[1] || n.getUTCDate()), mo = +(x[2] || n.getUTCMonth() + 1), y = +(x[3] || n.getUTCFullYear()), h = +x[4], mi = +x[5];
    if (h > 23 || mi > 59) return 0;
    if (hasD) { const c = new Date(Date.UTC(y, mo - 1, d)); if (c.getUTCMonth() != mo - 1 || c.getUTCDate() != d) return 0; }
    let at = Date.UTC(y, mo - 1, d, h, mi) - TZ;
    if (at <= now && !hasD) at += 864e5;
    else if (at <= now && !x[3]) at = Date.UTC(y + 1, mo - 1, d, h, mi) - TZ;
    return at > now ? at : 0;
  }
  function parseTtl(t) {
    const x = /^(\d+)\s*(daqiqa|daq|m|soat|s|h|kun|k|d)?$/i.exec(t.trim()); if (!x) return -1;
    const u = (x[2] || "soat").toLowerCase(), v = +x[1] * (/^(daq|m)/.test(u) ? 60 : /^(k|d$)/.test(u) ? 86400 : 3600);
    return v <= MAXTTL ? v : -1;
  }
  function parseButtons(t) {
    const rows = [];
    for (const line of t.split("\n")) {
      const row = [];
      for (const part of line.split("||")) {
        if (!part.trim()) continue;
        const i = part.lastIndexOf("|"), name = part.slice(0, i).trim(); let url = part.slice(i + 1).trim();
        if (/^(t\.me|telegram\.me)\//i.test(url)) url = "https://" + url;
        if (i < 0 || !name || !/^(https?:\/\/|tg:\/\/)\S+$/i.test(url)) return null;
        row.push({ text: name.slice(0, 60), url });
      }
      if (row.length) rows.push(row);
    }
    return rows;
  }

  const places = async () => { const c = await kanal.cfg(); return [...c.list, ...c.grps].map(x => ({ id: x.id, title: x.title || String(x.id) })); };
  async function panel(id, s) {
    s.step = "";
    const l = await places(), names = l.filter(x => s.to.has(x.id)).map(x => esc(x.title));
    await say(id, `⚙️ <b>Post sozlamalari</b>\n📍 Qayerga: ${names.join(", ") || "tanlanmagan"}\n🔘 Qo'shimcha tugmalar: ${s.rows.flat().length}\n🗑 Avto o'chirish: ${dur(s.ttl)}\n🕒 Vaqt: ${s.at ? when(s.at) : "hozir"}`,
      [[B("🔘 Tugma qo'shish", "p:btn"), B("📍 Qayerga", "p:to")], [B("🗑 Avto o'chirish", "p:ttl"), B("🕒 Vaqt belgilash", "p:at")], [B("👁 Ko'rish", "p:see"), B(s.at ? "✅ Rejalashtirish" : "✅ Yuborish", "p:go")], [B("✖️ Bekor", "p:x")]]);
  }
  async function preview(id, s) { try { await send(id, s); return true; } catch (e) { await say(id, "⚠️ Telegram postni qabul qilmadi (HTML xato bo'lishi mumkin): " + esc(e.message)); return false; } }
  const toList = async (id, s) => { const l = await places(); if (!l.length) return say(id, "Kanal yoki guruh yo'q. Avval /kanal orqali qo'shing."); return say(id, "📍 Qayerga yuboramiz? (bir nechtasini tanlash mumkin)", [...l.map((x, i) => [B(`${s.to.has(x.id) ? "✅" : "▫️"} ${x.title}`.slice(0, 50), "p:pl:" + i)]), [B("Tayyor ➡️", "p:panel")]]); };
  async function publish(d, to, ttl) {
    const ok = [], bad = [], names = new Map((await places()).map(x => [x.id, x.title]));
    for (const chat of to) {
      const name = esc(names.get(chat) || String(chat));
      try { const r = await send(chat, d); ok.push(name); if (ttl && r) await DEL.insertOne({ chat, msg: r.message_id, at: Date.now() + ttl * 1000 }); }
      catch (e) { bad.push(`${name}: ${esc(e.message)}`); }
    }
    return `${ok.length ? "✅ Yuborildi: " + ok.join(", ") : ""}${bad.length ? "\n⚠️ Yuborilmadi:\n" + bad.join("\n") : ""}`;
  }
  async function jobList(id) {
    const l = await JOBS.find({ st: "wait" }).sort({ at: 1 }).limit(20).toArray();
    if (!l.length) return say(id, "Rejalashtirilgan post yo'q.");
    return say(id, "🗓 Rejadagi postlar (bekor qilish uchun bosing):", l.map(j => [B(`✖️ ${when(j.at)} — ${j.label}`.slice(0, 60), "p:jx:" + j._id)]));
  }

  async function onCb(id, d) {
    const [, a, b] = d.split(":");
    if (a == "jobs") return jobList(id);
    if (a == "jx") { const r = await JOBS.deleteOne({ _id: b, st: "wait" }); return say(id, r.deletedCount ? "Bekor qilindi." : "Bu post allaqachon yuborilgan yoki o'chirilgan."); }
    if (a == "x") { S.delete(id); return say(id, "Bekor qilindi."); }
    if (a == "own") { S.set(id, fresh("content")); return say(id, "✍️ Postni yuboring: matn, rasm, video yoki fayl. Telegramdagi qalin/kursiv/havola ham, HTML teglar ham ishlaydi.\nBekor: /cancel"); }
    if (a == "mg") { S.set(id, fresh("search")); return say(id, "🔎 Manga nomini yozing:"); }
    const s = S.get(id); if (!s) return say(id, "Sessiya tugagan. /post ni qayta bosing.");
    if (a == "m") { s.mid = +b; if (await preview(id, s)) return panel(id, s); return; }
    if (!s.post && !s.mid) return;
    if (a == "panel") return panel(id, s);
    if (a == "btn") { s.step = "btn"; return say(id, "🔘 Tugmalarni yuboring, har qator alohida:\n<code>Matn | https://havola</code>\nBir qatorda ikkita tugma: <code>A | https://... || B | https://...</code>\nTugmalarni olib tashlash: <code>0</code>"); }
    if (a == "to") return toList(id, s);
    if (a == "pl") { const x = (await places())[+b]; if (x) s.to.has(x.id) ? s.to.delete(x.id) : s.to.add(x.id); return toList(id, s); }
    if (a == "ttl") { s.step = "ttl"; return say(id, "🗑 Qancha vaqtdan keyin o'chsin? Masalan: <code>30 daqiqa</code>, <code>5 soat</code>, <code>1 kun</code>. Eng ko'pi 47 soat. O'chirmaslik: <code>0</code>"); }
    if (a == "at") { s.step = "at"; return say(id, "🕒 Vaqtni yozing (Toshkent vaqti): <code>18:30</code> yoki <code>05.01.2027 18:30</code>. Hozir yuborish: <code>0</code>"); }
    if (a == "see") { await preview(id, s); return panel(id, s); }
    if (a == "go") {
      if (!s.to.size) return toList(id, s);
      if (s.at && s.at <= Date.now()) { s.at = 0; await say(id, "Belgilangan vaqt o'tib ketdi, qayta tanlang."); return panel(id, s); }
      S.delete(id); // ikki marta bosilsa takror yuborilmaydi
      const data = { post: s.post, mid: s.mid, rows: s.rows };
      if (s.at) {
        const mg = s.mid && await M.findOne({ _id: s.mid }, { projection: { title: 1 } });
        await JOBS.insertOne({ _id: crypto.randomBytes(6).toString("hex"), by: id, data, to: [...s.to], ttl: s.ttl, at: s.at, st: "wait", label: mg ? mg.title : (s.post.text || s.post.kind || "post").replace(/<[^>]*>/g, "").slice(0, 25) });
        return say(id, `🕒 Rejalashtirildi: <b>${when(s.at)}</b>`, [[B("🗓 Rejadagi postlar", "p:jobs")]]);
      }
      return say(id, await publish(data, [...s.to], s.ttl));
    }
  }
  const fresh = step => ({ step, post: null, mid: 0, rows: [], to: new Set(), ttl: 0, at: 0 });

  async function handle(u) {
    const q = u.callback_query;
    if (q) {
      const d = q.data || "", id = q.message && q.message.chat.id; if (!d.startsWith("p:")) return false;
      tg("answerCallbackQuery", { callback_query_id: q.id }).catch(() => {});
      if (id && ADMINS.has(String(q.from.id))) await onCb(id, d).catch(e => say(id, "Xato: " + esc(e.message)));
      return true;
    }
    const m = u.message; if (!m || m.chat.type !== "private" || !m.from || !ADMINS.has(String(m.from.id))) return false;
    const id = m.chat.id, text = (m.text || "").trim();
    if (/^\/post(@\w+)?$/i.test(text)) { S.delete(id); await say(id, "Qanday post yubormoqchisiz?", [[B("👤 Shaxsiy", "p:own"), B("📚 Manga", "p:mg")], [B("🗓 Rejadagi postlar", "p:jobs")]]); return true; }
    const s = S.get(id); if (!s) return false;
    if (/^\/cancel/i.test(text)) { S.delete(id); await say(id, "Bekor qilindi."); return true; }
    if (text.startsWith("/")) { S.delete(id); return false; }
    if (!s.step) return false;
    if (s.step == "content") {
      if (m.media_group_id) { if (s.album != m.media_group_id) { s.album = m.media_group_id; await say(id, "Albom (bir nechta rasm) hozircha qo'llanmaydi. Bitta rasm yoki video yuboring."); } return true; }
      s.post = capture(m);
      s.rows = ((m.reply_markup && m.reply_markup.inline_keyboard) || []).map(r => r.filter(x => x.url).map(x => ({ text: x.text, url: x.url }))).filter(r => r.length); // uzatilgan postdagi tugmalar
      if (await preview(id, s)) await panel(id, s); else s.post = null;
      return true;
    }
    if (!text) return true;
    if (s.step == "search") {
      const l = await M.find({ title: { $regex: text.slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } }, { projection: { title: 1, type: 1 } }).limit(10).toArray();
      await say(id, l.length ? "Qaysi biri?" : "Topilmadi, boshqacha yozing.", l.length ? l.map(x => [B(`${x.title} (${x.type})`.slice(0, 60), "p:m:" + x._id)]) : undefined);
    } else if (s.step == "btn") {
      const rows = text == "0" ? [] : parseButtons(text);
      if (!rows) await say(id, "Format xato. <code>Matn | https://havola</code>");
      else { s.rows = rows; if (await preview(id, s)) await panel(id, s); else s.rows = []; }
    } else if (s.step == "ttl") {
      const v = text == "0" ? 0 : parseTtl(text);
      if (v < 0) await say(id, "Tushunmadim. Masalan: <code>5 soat</code> (eng ko'pi 47 soat)."); else { s.ttl = v; await panel(id, s); }
    } else if (s.step == "at") {
      const v = text == "0" ? 0 : parseTime(text);
      if (text != "0" && !v) await say(id, "Vaqt xato yoki o'tib ketgan. Masalan: <code>18:30</code>"); else { s.at = v; await panel(id, s); }
    }
    return true;
  }

  let running = false;
  async function tick() {
    if (running) return; running = true;
    try {
      for (let j; (j = await JOBS.findOneAndUpdate({ st: "wait", at: { $lte: Date.now() } }, { $set: { st: "run" } }));) {
        const res = await publish(j.data, j.to, j.ttl).catch(e => "⚠️ " + esc(e.message));
        await JOBS.deleteOne({ _id: j._id });
        await say(j.by, "🕒 Rejadagi post:\n" + res);
      }
      for (const x of await DEL.find({ at: { $lte: Date.now() } }).limit(50).toArray()) {
        await tg("deleteMessage", { chat_id: x.chat, message_id: x.msg }).catch(e => console.error("post o'chirish:", e.message));
        await DEL.deleteOne({ _id: x._id });
      }
    } catch (e) { console.error("post tick:", e.message); } finally { running = false; }
  }
  setInterval(tick, 15000);
  return { handle, _t: { toHtml, parseTime, parseTtl, parseButtons, capture, tick } };
};
