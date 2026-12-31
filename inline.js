// inline.js — inline qidiruv: istalgan chatda «@AniManxwaBot Soya» deb yozilsa, mos mangalar chiqadi, tanlansa post yuboriladi.
// bot.js dan ulanadi: require("./inline")({...}) -> { handle }
module.exports = function (X) {
  const { app, tg, M, db, sharp, base, kanal } = X;
  const PAGE = 20;
  const norm = s => String(s || "").toLowerCase().replace(/[ʻʼ'’‘`´]/g, "").replace(/[^a-z0-9\u0400-\u04ff]+/g, " ").trim();

  // nomlar ro'yxati 60 soniya xotirada turadi (muqovalarsiz, RAM tejash uchun). 18+ va o'chirilgan asarlar kirmaydi.
  let IDX = { t: 0, list: [] };
  async function index() {
    if (Date.now() - IDX.t < 60000) return IDX.list;
    const l = await M.find({}, { projection: { title: 1, titleEn: 1, titleRu: 1, titleJaEn: 1, age: 1, off: 1 } }).toArray();
    IDX = { t: Date.now(), list: l.filter(x => x.title && !x.off && !(x.age >= 18)).map(x => ({ id: x._id, names: [x.title, x.titleEn, x.titleRu, x.titleJaEn].map(norm).filter(Boolean) })) };
    return IDX.list;
  }
  // 0 - nom shu bilan boshlanadi, 1 - so'z boshi, 2 - nom ichida
  function rank(names, q, words) {
    let best = 9;
    for (const n of names) {
      if (!words.every(w => n.includes(w))) continue;
      best = Math.min(best, n.startsWith(q) ? 0 : (" " + n).includes(" " + q) ? 1 : 2);
    }
    return best;
  }
  async function search(query) {
    const q = norm(query), list = await index();
    if (!q) return query.trim() ? [] : [...list].sort((a, b) => b.id - a.id).map(x => x.id); // bo'sh: eng yangilari
    const words = q.split(" ");
    return list.map(x => ({ id: x.id, r: rank(x.names, q, words) })).filter(x => x.r < 9).sort((a, b) => a.r - b.r || b.id - a.id).map(x => x.id);
  }

  // Main Mini App BotFather'da sozlanganmi (5 daqiqada bir tekshiriladi)
  let ME = { t: 0, v: {} };
  async function me() {
    if (Date.now() - ME.t > 300000) { const v = await tg("getMe").catch(() => null); if (v) ME = { t: Date.now(), v }; }
    return ME.v;
  }

  async function result(mg, bot) {
    const c = await kanal.cfg(), u = await kanal.urls(mg), card = await kanal.cardOf(mg, c.gtmpl, "");
    const cover = String(mg.cover || "");
    const img = cover && base ? `${base}/tg/cover/${mg._id}.jpg` : /^https:\/\//i.test(cover) ? cover : "";
    // tayyor Mini App havolasi; Main Mini App sozlanmagan bo'lsa, botdagi o'qish posti ochiladi
    // havola nomi bilan: startapp=manhwa_falokat-... (nom lotincha bo'lmasa id_<son>)
    const sl = new URL(u.web).searchParams.get("s"), sp = sl === String(mg._id) ? "id_" + mg._id : `${String(mg.type || "manga").toLowerCase()}_${sl}`;
    const read = bot.has_main_web_app ? `https://t.me/${bot.username}?startapp=${sp.length <= 512 ? sp : "id_" + mg._id}` : u.bot;
    const rows = [[{ text: kanal.BTN.web, url: u.web }, { text: kanal.BTN.app, url: u.app }]];
    if (read) rows.push([{ text: kanal.BTN.start, url: read }]);
    return {
      type: "article", id: String(mg._id), title: String(mg.title),
      description: [mg.type, (mg.chapters || []).length + " bob", (mg.genres || []).slice(0, 3).join(", ")].filter(Boolean).join(" · "),
      ...(img ? { thumbnail_url: img + (base ? "?s=1" : "") } : {}),
      input_message_content: { message_text: card.text, parse_mode: "HTML", link_preview_options: img ? { url: img, prefer_large_media: true, show_above_text: true } : { is_disabled: true } },
      reply_markup: { inline_keyboard: rows }
    };
  }

  async function handle(u) {
    const q = u.inline_query; if (!q) return false;
    const off = Math.max(0, +q.offset || 0), ids = await search(q.query || ""), page = ids.slice(off, off + PAGE);
    const docs = page.length ? await M.find({ _id: { $in: page } }).toArray() : [], map = new Map(docs.map(d => [d._id, d]));
    const bot = await me(), results = [];
    for (const id of page) if (map.has(id)) results.push(await result(map.get(id), bot));
    await tg("answerInlineQuery", { inline_query_id: q.id, results, cache_time: 30, next_offset: off + PAGE < ids.length ? String(off + PAGE) : "" });
    return true;
  }

  // Telegram muqovani shu manzildan oladi (bazadagi base64 yoki webp rasm JPEG ga aylantiriladi)
  app.get("/tg/cover/:id.jpg", async (q, r) => {
    try {
      const mg = await M.findOne({ _id: +q.params.id }, { projection: { cover: 1, age: 1, off: 1 } });
      const c = String((mg && !mg.off && !(mg.age >= 18) && mg.cover) || "");
      let buf;
      if (/^data:image\//.test(c)) buf = Buffer.from(c.split(",")[1], "base64");
      else if (/^https?:\/\//.test(c)) { const x = await fetch(c, { signal: AbortSignal.timeout(20000) }); if (x.ok) buf = Buffer.from(await x.arrayBuffer()); }
      if (!buf) return r.sendStatus(404);
      const size = q.query.s ? 200 : 900;
      const out = await sharp(buf, { failOn: "none" }).rotate().resize({ width: size, height: Math.round(size * 1.5), fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
      r.set("Cache-Control", "public, max-age=3600").type("image/jpeg").send(out);
    } catch (e) { console.error("inline muqova:", e.message); r.sendStatus(404); }
  });

  return { handle };
};
