// --- Cloudflare R2 (S3 bilan mos) ombori: rasmlar shu yerga yuklanadi, cdn orqali beriladi. Kalitlar faqat Render o'zgaruvchilarida ---
let store = null;
try {
  const E = process.env;
  if (E.S3_ENDPOINT && E.S3_BUCKET && E.S3_KEY && E.S3_SECRET && E.CDN_URL) {
    const { S3Client, PutObjectCommand, ListObjectsV2Command, DeleteObjectsCommand } = require("@aws-sdk/client-s3"), { getSignedUrl } = require("@aws-sdk/s3-request-presigner"), cdn = E.CDN_URL.replace(/\/+$/, "");
    const s3 = new S3Client({ region: "auto", endpoint: E.S3_ENDPOINT, forcePathStyle: true, credentials: { accessKeyId: E.S3_KEY, secretAccessKey: E.S3_SECRET }, requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED" });
    store = { put: async (key, body, ct) => { await s3.send(new PutObjectCommand({ Bucket: E.S3_BUCKET, Key: key, Body: body, ContentType: ct, CacheControl: "public, max-age=31536000, immutable" })); return cdn + "/" + key; } };
    store.sign = (key, ct) => getSignedUrl(s3, new PutObjectCommand({ Bucket: E.S3_BUCKET, Key: key, ContentType: ct }), { expiresIn: 900 }); store.pub = k => cdn + "/" + k;
    store.key = u => (typeof u === "string" && u.startsWith(cdn + "/")) ? u.slice(cdn.length + 1) : null;
    store.list = async prefix => { const out = []; let ct; do { const r = await s3.send(new ListObjectsV2Command({ Bucket: E.S3_BUCKET, Prefix: prefix, ContinuationToken: ct })); (r.Contents || []).forEach(o => out.push({ key: o.Key, size: o.Size, at: +o.LastModified })); ct = r.IsTruncated ? r.NextContinuationToken : undefined; } while (ct); return out; };
    store.del = async keys => { for (let i = 0; i < keys.length; i += 1000) await s3.send(new DeleteObjectsCommand({ Bucket: E.S3_BUCKET, Delete: { Objects: keys.slice(i, i + 1000).map(Key => ({ Key })), Quiet: true } })); };
    console.log("R2 ombori ulandi:", cdn);
  }
} catch (e) { console.error("R2 ulanmadi (Cloudinary ishlayveradi):", e.message); }
const mediaDel = async urls => { // bazadan o'chirilgan narsaning fayllarini R2 dan ham o'chiradi
  if (!store || !store.del) return 0;
  const keys = [...new Set((urls || []).map(u => store.key(typeof u === "string" ? u : u && u.u)).filter(Boolean))];
  if (keys.length) try { await store.del(keys); } catch (e) { console.error("R2 o'chirish:", e.message); } return keys.length;
};
const express = require("express"), cors = require("cors"), crypto = require("crypto"), { MongoClient, ObjectId } = require("mongodb");
const { MONGODB_URI, ADMIN_PASS_1, ADMIN_PASS_2 } = process.env;
const IS_RENDER = process.env.RENDER === "true";
const IS_RAILWAY = !!(process.env.RAILWAY_PUBLIC_DOMAIN || process.env.RAILWAY_STATIC_URL);
const LOCAL_BOT = process.env.LOCAL_BOT === "true"; // kompyuterda ishlaydigan bot (start.bat)
const BOT_ONLY = LOCAL_BOT || process.env.BOT_ONLY === "true" || (IS_RAILWAY && process.env.BOT_ONLY !== "false");
const BOT_ENABLED = LOCAL_BOT || process.env.BOT_ENABLED === "true" || (!IS_RENDER && process.env.BOT_ENABLED !== "false");
const PUBLIC_BASE = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || process.env.RAILWAY_STATIC_URL || process.env.RAILWAY_PUBLIC_DOMAIN;
if (!MONGODB_URI || (!BOT_ONLY && (!ADMIN_PASS_1 || !ADMIN_PASS_2))) { console.error(BOT_ONLY ? "MONGODB_URI kerak" : "MONGODB_URI, ADMIN_PASS_1 va ADMIN_PASS_2 kerak"); process.exit(1); }
if (BOT_ONLY && BOT_ENABLED && !process.env.BOT_TOKEN) { console.error("BOT_ONLY rejimida BOT_TOKEN kerak"); process.exit(1); }
if (!LOCAL_BOT && BOT_ONLY && BOT_ENABLED && !PUBLIC_BASE) { console.error("BOT_ONLY rejimida Railway public domain yoki PUBLIC_URL kerak"); process.exit(1); }
const SECRET = process.env.SESSION_SECRET || crypto.createHash("sha256").update(MONGODB_URI + (ADMIN_PASS_2 || "")).digest("hex");
const app = express(); app.disable("x-powered-by"); app.set("trust proxy", 1); app.use(cors());
app.use((q, r, n) => {
  if (!BOT_ONLY || q.path === "/health" || /^\/tg\/[a-f0-9]{32}$/.test(q.path) || /^\/tg\/cover\/\d+\.jpg$/.test(q.path) || /^\/(mangaedit$|api\/medit\/)/.test(q.path) || /^\/(agent|api\/agent)$/.test(q.path)) return n();
  return r.sendStatus(404);
});
app.get("/health", (q, r) => r.json({ ok: true, mode: BOT_ONLY ? "bot" : "api" }));
app.use(express.json({ limit: "2mb" }));
try { app.use(require("compression")()); } catch (e) { console.log("compression o'rnatilmagan"); }
let MCACHE = { t: 0, j: "", s: "" }; // manga ro'yxati 20 soniya xotirada turadi (ko'p foydalanuvchida server tez ishlashi uchun)
app.use((q, r, n) => { if (q.method !== "GET" && /^\/api\/admin\//.test(q.path)) MCACHE.t = 0; n(); });
let M, P, C, N, D, R, A, U, S, SM, SP, SR, L, G, GC, CM, RL; // manga, pages, cfg, bildirishnomalar, qurilmalar, baholar

const sign = o => { const b = Buffer.from(JSON.stringify(o)).toString("base64url"); return b + "." + crypto.createHmac("sha256", SECRET).update(b).digest("base64url"); };
const verify = t => { try { const [b, s] = String(t).split("."); const e = crypto.createHmac("sha256", SECRET).update(b).digest("base64url");
  if (s.length !== e.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(e))) return null;
  const o = JSON.parse(Buffer.from(b, "base64url")); return o.exp > Date.now() ? o : null; } catch (e) { return null; } };
const same = (a, b) => crypto.timingSafeEqual(crypto.createHash("sha256").update(String(a)).digest(), crypto.createHash("sha256").update(String(b)).digest());
const admTr = lvl => async (q, r, n) => { // admin yoki faol tarjimon (akkaunt tokeni bilan)
  const t = verify((q.headers.authorization || "").replace(/^Bearer /, "")); if (t && t.lvl >= lvl) return n();
  const g = gsess(q); if (g && g.g) { const a = await G.findOne({ _id: g.g }); if (a && a.tr && a.tr.until > Date.now() && !a.trban) { q.tr = a; return n(); } }
  r.status(401).json({ error: "Faqat admin yoki faol tarjimon" });
};
const ownTr = async (q, r, n) => { // tarjimon faqat o'z mangalarini o'zgartira oladi
  if (q.tr) { const mg = await M.findOne({ _id: +q.params.id }, { projection: { owner: 1 } }); if (!mg || mg.owner !== q.tr._id) return r.status(403).json({ error: "Bu manga sizniki emas" }); }
  n();
};
const adm = lvl => (q, r, n) => { const t = verify((q.headers.authorization || "").replace(/^Bearer /, "")); if (!t || !(t.lvl >= lvl)) return r.status(401).json({ error: "Ruxsat yo'q" }); n(); };
const wrap = f => (q, r) => f(q, r).catch(e => { console.error(q.method, q.path, e); r.status(500).json({ error: "Server xatosi" + (q.headers.authorization ? ": " + String(e.message).slice(0, 160) : "") }); });
const str = (v, n) => String(v == null ? "" : v).slice(0, n), num = v => Number.isFinite(+v) ? +v : 0;
const list = (a, n) => (Array.isArray(a) ? a : []).slice(0, 30).map(x => str(x, n));
const clean = b => ({ title: str(b.title, 120), desc: str(b.desc, 4000), author: str(b.author, 120), studio: str(b.studio, 120), year: num(b.year),
  type: ["Manga", "Manhwa", "Manhua", "Novella"].includes(b.type) ? b.type : "Manga", status: b.status == "Tugallangan" ? "Tugallangan" : "Ongoing",
  pay: b.pay == "Obuna" ? "Obuna" : "Bepul", vols: num(b.vols), seasons: num(b.seasons), genres: list(b.genres, 40), tags: list(b.tags, 40), cover: str(b.cover, 300000),
  ...(b.covers === undefined ? {} : { covers: (Array.isArray(b.covers) ? b.covers : []).map(c => ({ u: str(c && c.u, 500), n: Math.max(0, num(c && c.n)) })).filter(c => /^https:\/\//i.test(c.u)).slice(0, 20) }), // qo'shimcha muqovalar (jildlar)
  ...(b.age === undefined ? {} : { age: [0, 6, 12, 13, 16, 18].includes(+b.age) ? +b.age : 0 }),
  ...(b.off === undefined ? {} : { off: !!b.off }), ...(b.trName === undefined ? {} : { trName: str(b.trName, 100), trUrl: /^https?:\/\//i.test(str(b.trUrl, 300)) ? str(b.trUrl, 300) : "" }), ...(b.titleJa === undefined ? {} : { titleJa: str(b.titleJa, 150) }), ...(b.titleJaEn === undefined ? {} : { titleJaEn: str(b.titleJaEn, 150) }), ...(b.titleEn === undefined ? {} : { titleEn: str(b.titleEn, 150) }), ...(b.titleRu === undefined ? {} : { titleRu: str(b.titleRu, 150) }) }); // yosh chegarasi (eski ilovalar yubormasa, o'zgarmaydi)
const nextId = async () => (await C.findOneAndUpdate({ _id: "mid" }, { $inc: { n: 1 } }, { upsert: true, returnDocument: "after" })).n;
const bz = async () => ((await C.findOne({ _id: "baza" })) || { list: [] }).list;
const fails = new Map();

// --- yosh chegarasi: foydalanuvchi yoshi Google akkauntdan olinadi ---
const pad = n => String(n).padStart(2, "0");
const ageOf = bd => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(bd || ""); if (!m) return null; const n = new Date(); let a = n.getUTCFullYear() - +m[1]; if (n.getUTCMonth() + 1 < +m[2] || (n.getUTCMonth() + 1 == +m[2] && n.getUTCDate() < +m[3])) a--; return a >= 0 && a < 130 ? a : null; };
const gsess = q => verify(String(q.headers["x-auth"] || "")); // Google sessiya tokeni (admin tokenidan alohida)
// admin -> 99, Google bilan kirgan -> yoshi, kirmagan yoki yoshi noma'lum -> null (18+ ko'rsatilmaydi)
const viewer = q => { const a = verify((q.headers.authorization || "").replace(/^Bearer /, "")); if (a && a.lvl >= 1) return 99; const t = gsess(q); return t && t.g ? ageOf(t.bd) : null; };

app.get("/", (q, r) => r.send("AniManxwa API ishlayapti"));

// --- hamma uchun ---
const mlist = async (safe, adm) => { if (Date.now() - MCACHE.t >= 20000) { const l = (await M.find({}).sort({ _id: 1 }).toArray()).map(m => ({ id: m._id, ...m, _id: undefined })); const ows = [...new Set(l.map(m => m.owner).filter(Boolean))], onm = new Map((ows.length ? await G.find({ _id: { $in: ows } }, { projection: { name: 1 } }).toArray() : []).map(a => [a._id, a.name])); l.forEach(m => { if (m.owner) { m.trn = onm.get(m.owner) || ""; delete m.owner; } }); MCACHE = { t: Date.now(), j: JSON.stringify(l), s: JSON.stringify(l.filter(m => !m.off && !(m.age >= 18))), p: JSON.stringify(l.filter(m => !m.off)) }; } return adm ? MCACHE.j : safe ? MCACHE.s : MCACHE.p; };
app.get("/api/manga", wrap(async (q, r) => { r.set("Content-Type", "application/json; charset=utf-8").set("Cache-Control", "private, no-cache").set("Vary", "Authorization, X-Auth").send(await mlist(!(viewer(q) >= 18), viewer(q) === 99)); }));
// ================= TANGA (valyuta) =================
// har soatda 1 tanga (kuniga 24 gacha) yig'iladi, "Olish" bosilmasa soat 10:00 da yonadi; bir kun umuman kirilmasa bepul tangalar yonadi
const FREE = 5; // akkauntsiz ham o'qiladigan dastlabki boblar soni
const CFG0 = { start: 50, vip: 10, day: 100, ten: 1000, tr: 1000, share: 70, cap: 20, cap10: 20, overCap: 5, serverPush: 0, maxDay: 24, pushFrom: 8, pushTo: 23,
  tariffs: [{ id: "t7", name: "7 kunlik test", price: 5000, coins: 500 }, { id: "t30", name: "1 oylik", price: 10000, coins: 1500 }, { id: "t60", name: "2 oylik", price: 18000, coins: 2500 }, { id: "t90", name: "3 oylik", price: 27000, coins: 5000 }, { id: "t180", name: "6 oylik", price: 55000, coins: 10000 }, { id: "t365", name: "1 yillik", price: 100000, coins: 22000 }] };
let CCACHE = { t: 0, v: CFG0 };
const ccfg = async () => { if (Date.now() - CCACHE.t < 3e4) return CCACHE.v; const d = await C.findOne({ _id: "coin" }); CCACHE = { t: Date.now(), v: { ...CFG0, ...((d && d.v) || {}) } }; return CCACHE.v; };
const TZ = 5 * 36e5, RH = 10 * 36e5, DAY = 864e5; // Toshkent vaqti (UTC+5), kun 10:00 da yangilanadi
const cycOf = t => Math.floor((t + TZ - RH) / DAY), cycStart = c => c * DAY - TZ + RH;
async function wload(a, now = Date.now()) { // hamyonni yangilaydi (yonish, yangi foydalanuvchi, botdan kelgan tangalar)
  const cfg = await ccfg(), w = a.w ? { ...a.w } : { f: 0, p: 0, cyc: -1, cl: 0, lv: -1 }, c = cycOf(now); let burned = 0;
  if (!w.init) { w.init = 1; w.f = cfg.start; w.lv = c; w.cyc = c; w.cl = 0; }
  else { if (c - w.lv >= 2) { burned = w.f; w.f = 0; } w.lv = c; if (w.cyc !== c) { w.cyc = c; w.cl = 0; } }
  if (a.uid) { const dv = await D.findOne({ _id: a.uid }, { projection: { cp: 1 } }); if (dv && dv.cp) { w.p += dv.cp; await D.updateOne({ _id: a.uid }, { $unset: { cp: "" } }); } }
  const accr = Math.min(cfg.maxDay, Math.floor((now - cycStart(c)) / 36e5) + 1);
  return { w, c, avail: Math.max(0, accr - w.cl), burned, left: cycStart(c + 1) - now, cfg };
}
const wbal = w => w.f + w.p, wspend = (w, n) => { const f = Math.min(w.f, n); w.f -= f; w.p -= n - f; };
const wsave = (a, w, extra) => G.updateOne({ _id: a._id }, { $set: { w, ...(extra || {}) } });
const acct = async (q, r) => { const t = gsess(q); if (!t || !t.g) { r.status(401).json({ error: "Avval akkauntga kiring", need: "login" }); return null; } const a = await G.findOne({ _id: t.g }); if (!a) { r.status(401).json({ error: "Akkaunt topilmadi", need: "login" }); return null; } return a; };
const winfo = (a, L) => ({ aid: a._id, bal: wbal(L.w), f: L.w.f, p: L.w.p, avail: L.avail, left: L.left, burned: L.burned, sub: a.sub && a.sub.until > Date.now() ? { until: a.sub.until, cap: a.sub.cap || 0, used: (a.sub.d === L.c ? (a.sub.ids || []).length : 0) } : null, tr: a.tr && a.tr.until > Date.now() ? { until: a.tr.until, earn: (a.trs && a.trs.earn) || 0, unl: (a.trs && a.trs.unl) || 0 } : null, cfg: { start: L.cfg.start, vip: L.cfg.vip, day: L.cfg.day, ten: L.cfg.ten, tr: L.cfg.tr, cap: L.cfg.cap, cap10: L.cfg.cap10, overCap: L.cfg.overCap, share: L.cfg.share, maxDay: L.cfg.maxDay, tariffs: L.cfg.tariffs } });
app.get("/api/coins", wrap(async (q, r) => { const a = await acct(q, r); if (!a) return; const L = await wload(a); await wsave(a, L.w); r.set("Cache-Control", "no-store").json(winfo(a, L)); }));
app.get("/api/coin/cfg", wrap(async (q, r) => { const c = await ccfg(); r.json({ start: c.start, vip: c.vip, day: c.day, ten: c.ten, tr: c.tr, cap: c.cap, cap10: c.cap10, overCap: c.overCap, share: c.share, tariffs: c.tariffs }); }));
// ================= TELEGRAM MINI APP (bot orqali o'qish) =================
const MINI_TOKEN = () => process.env.MINI_BOT_TOKEN || process.env.BOT_TOKEN || "";
const tgInit = init => { // Telegram initData imzosini tekshiradi (soxta so'rovdan himoya)
  const tk = MINI_TOKEN(), p = new URLSearchParams(String(init || "")), hash = p.get("hash"); if (!tk || !hash) return null; p.delete("hash");
  const dcs = [...p.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => k + "=" + v).join("\n");
  const sk = crypto.createHmac("sha256", "WebAppData").update(tk).digest(), h = crypto.createHmac("sha256", sk).update(dcs).digest("hex");
  if (h.length !== hash.length || !crypto.timingSafeEqual(Buffer.from(h), Buffer.from(hash))) return null;
  if (Date.now() / 1000 - (+p.get("auth_date") || 0) > 86400) return null;
  try { return JSON.parse(p.get("user") || "null"); } catch (e) { return null; }
};
app.post("/api/mini/auth", wrap(async (q, r) => {
  const u = tgInit((q.body || {}).initData); if (!u || !u.id) { if (!MINI_TOKEN()) console.error("Mini App: BOT_TOKEN (yoki MINI_BOT_TOKEN) kiritilmagan"); return r.status(401).json({ error: MINI_TOKEN() ? "Telegram tasdiqlamadi" : "Serverda BOT_TOKEN sozlanmagan" }); }
  const sub = "tg" + u.id, name = [u.first_name, u.last_name].filter(Boolean).join(" ") || u.username || "Foydalanuvchi";
  await G.updateOne({ _id: sub }, { $setOnInsert: { name, tg: u.id, username: u.username || "", email: "", at: Date.now(), first: Date.now() } }, { upsert: true }); // ilovadagi Telegram kirish bilan bir xil akkaunt
  const a = await G.findOne({ _id: sub });
  r.set("Cache-Control", "no-store").json({ token: sign({ g: a._id, bd: a.bd || null, exp: Date.now() + 7 * 864e5 }), user: { name: a.name, picture: a.picture || "", tr: !!(a.tr && a.tr.until > Date.now() && !a.trban) } });
}));
app.get("/api/mini/manga", wrap(async (q, r) => { // bitta manga: ma'lumot, boblar ro'yxati va shu foydalanuvchining o'qish joyi
  const id = +q.query.id || 0, t = str(q.query.t, 12).toLowerCase(), sl = str(q.query.s, 120).toLowerCase();
  let mg = id ? await M.findOne({ _id: id }) : null;
  if (!mg && sl) { const l = await M.find({}, { projection: { title: 1, type: 1 } }).toArray(); const f = l.find(x => (!t || String(x.type).toLowerCase() == t) && slug(x.title) == sl) || l.find(x => slug(x.title) == sl); if (f) mg = await M.findOne({ _id: f._id }); }
  if (!mg || (mg.off && viewer(q) !== 99)) return r.status(404).json({ error: "Manga topilmadi" });
  if (mg.age >= 18 && !(viewer(q) >= 18)) return r.status(403).json({ error: "Bu manga 18+. AniManxwa ilovasida tug'ilgan sanangizni kiriting", need: "age", title: mg.title });
  const cs = [...(mg.chapters || [])].sort((a, b) => a.num - b.num).map(c => ({ id: c.id, num: c.num, title: c.title || "", vip: c.vip ? 1 : 0 })); let prog = null;
  const gs = gsess(q); if (gs && gs.g) { const a = await G.findOne({ _id: gs.g }, { projection: { data: 1 } }), rc = a && a.data && a.data.rc && a.data.rc[mg._id]; if (rc) { let best = null; for (const k in rc) if (!best || (rc[k].t || 0) > (best.t || 0)) best = { cid: +k, ...rc[k] }; prog = best; } }
  r.set("Cache-Control", "no-store").json({ id: mg._id, title: mg.title, type: mg.type, cover: mg.cover || "", desc: mg.desc || "", genres: mg.genres || [], status: mg.status || "", author: mg.author || "", age: mg.age || 0, chapters: cs, free: FREE, prog });
}));
app.get("/api/tr/mine", wrap(async (q, r) => { // tarjimonning o'z mangalari va daromadi
  const a = await acct(q, r); if (!a) return; const l = await M.find({ owner: a._id }, { projection: { title: 1 } }).toArray();
  r.set("Cache-Control", "no-store").json({ ids: l.map(m => m._id), aid: a._id, active: !!(a.tr && a.tr.until > Date.now() && !a.trban), earn: (a.trs && a.trs.earn) || 0, unl: (a.trs && a.trs.unl) || 0 });
}));
app.post("/api/coins/claim", wrap(async (q, r) => { const a = await acct(q, r); if (!a) return; const L = await wload(a), n = L.avail; L.w.f += n; L.w.cl += n; await wsave(a, L.w); r.json({ got: n, ...winfo(a, { ...L, avail: 0 }) }); }));
app.post("/api/coins/buy", wrap(async (q, r) => { // tangaga obuna yoki tarjimonlik sotib olish
  const a = await acct(q, r); if (!a) return; const item = String((q.body || {}).item || ""), L = await wload(a), cfg = L.cfg, price = { day: cfg.day, ten: cfg.ten, tr: cfg.tr }[item];
  if (!price) return r.status(400).json({ error: "Noma'lum tarif" });
  if (wbal(L.w) < price) return r.status(402).json({ error: "Tanga yetarli emas", need: "coins", cost: price, bal: wbal(L.w) });
  wspend(L.w, price); const now = Date.now(), set = {};
  if (item === "tr") { const base = Math.max(now, (a.tr && a.tr.until) || 0); set.tr = { until: base + 30 * DAY }; }
  else { const sb = a.sub || {}, base = Math.max(now, sb.until || 0); const nc = item === "day" ? cfg.cap : cfg.cap10, cur = sb.until > now ? (sb.cap || 0) : null; set.sub = { until: base + (item === "day" ? 1 : 10) * DAY, cap: cur == null ? nc : (cur === 0 || nc === 0 ? 0 : Math.max(cur, nc)), d: sb.d, ids: sb.ids || [] }; }
  a.sub = set.sub || a.sub; a.tr = set.tr || a.tr; await wsave(a, L.w, set); r.json({ ok: 1, ...winfo(a, L) });
}));
app.get("/api/admin/coin", adm(1), wrap(async (q, r) => r.json(await ccfg())));
app.put("/api/admin/coin", adm(1), wrap(async (q, r) => { // "Obuna tarifi": narxlar va tangalar paketlari
  const b = q.body || {}, c = b.cfg || {}, v = {}, n = x => Math.max(0, Math.min(1e7, Math.floor(+x) || 0));
  for (const k of ["start", "vip", "day", "ten", "tr", "share", "cap", "cap10", "overCap", "serverPush", "maxDay", "pushFrom", "pushTo"]) if (c[k] !== undefined) v[k] = n(c[k]);
  if (Array.isArray(b.tariffs)) v.tariffs = b.tariffs.slice(0, 20).map((t, i) => ({ id: str(t.id || "t" + i, 12).replace(/[^\w]/g, ""), name: str(t.name, 40), price: n(t.price), coins: n(t.coins), ...(t.days === undefined || t.days === "" ? {} : { days: n(t.days) }) })).filter(t => t.name && t.coins > 0);
  const old = await C.findOne({ _id: "coin" }); await C.updateOne({ _id: "coin" }, { $set: { v: { ...((old && old.v) || {}), ...v } } }, { upsert: true }); CCACHE.t = 0; r.json(await ccfg());
}));
app.post("/api/coins/notif", wrap(async (q, r) => { const xu = String(q.headers["x-uid"] || ""); if (/^\d{10,40}$/.test(xu)) await D.updateOne({ _id: xu }, { $set: { cn: (q.body || {}).on !== false } }, { upsert: true }); r.json({ ok: 1 }); }));
app.get("/api/chapter/:m/:c", wrap(async (q, r) => {
  const mid = +q.params.m, cid = +q.params.c, mg = await M.findOne({ _id: mid }, { projection: { age: 1, chapters: 1, owner: 1, off: 1 } }), v = viewer(q);
  if (mg && mg.off && v !== 99) return r.status(404).json({ error: "Manga topilmadi" });
  if (mg && mg.age >= 18 && !(v >= 18)) return r.status(403).json({ error: "Bu manga 18+. Ko'rish uchun 18 yoshdan katta bo'lib, akkauntga kiring", need: "login" });
  let coins = null;
  if (mg && v !== 99) { // adminlar uchun cheklov yo'q
    const cs = [...(mg.chapters || [])].sort((a, b) => a.num - b.num), idx = cs.findIndex(x => x.id == cid), chap = idx >= 0 ? cs[idx] : null, vip = !!(chap && chap.vip);
    if (vip || idx >= FREE) {
      const now = Date.now(), t = gsess(q), key = mid + "_" + cid; let a = t && t.g ? await G.findOne({ _id: t.g }) : null;
      const ids = []; if (a && a.uid) ids.push(a.uid); const xu = String(q.headers["x-uid"] || ""); if (/^\d{10,40}$/.test(xu)) ids.push(xu);
      let devPrem = false; for (const u2 of ids) { const dv = await D.findOne({ _id: u2 }); if (dv && dv.premium > now) devPrem = true; }
      if (!devPrem) {
        if (!a) return r.status(403).json({ error: vip ? "Ushbu bob obunachilar uchun. Davom etish uchun akkauntga kiring" : "Bu bobni o'qish uchun akkaunt yarating yoki kiring", need: "login" });
        const L = await wload(a), cfg = L.cfg; let ok = false;
        const sb = a.sub; let capHit = false; // tangaga olingan obuna: kunlik bob chegarasi bor
        if (sb && sb.until > now) { const ids2 = sb.d === L.c ? (sb.ids || []) : []; if (ids2.includes(key)) ok = true; else if (!sb.cap || ids2.length < sb.cap) { ids2.push(key); await G.updateOne({ _id: a._id }, { $set: { "sub.d": L.c, "sub.ids": ids2 } }); ok = true; } else capHit = true; }
        if (!ok && a.unl && a.unl[key]) ok = true; // avval ochilgan bob
        if (!ok) {
          const cost = vip ? (capHit ? cfg.overCap : cfg.vip) : 1, bal = wbal(L.w);
          if (vip && q.query.buy !== "1") return r.status(402).json({ error: capHit ? "Kunlik obuna chegarasi tugadi. Bonus narx: " + cost + " tanga" : "Bu bob obunachilar uchun: " + cost + " tanga evaziga ochishingiz mumkin", need: "coin", cost, bal, avail: L.avail });
          if (bal < cost) return r.status(402).json({ error: "Tanga yetarli emas", need: "coins", cost, bal, avail: L.avail, left: L.left });
          wspend(L.w, cost); await wsave(a, L.w, { ["unl." + key]: now }); coins = { spent: cost, bal: wbal(L.w) };
          if (vip && mg.owner && mg.owner !== a._id) await G.updateOne({ _id: mg.owner }, { $inc: { "w.p": Math.floor(cost * cfg.share / 100), "trs.earn": Math.floor(cost * cfg.share / 100), "trs.unl": 1 } }); // tarjimonga ulushi (70%)
        } else { await wsave(a, L.w); }
      }
    }
  }
  const p = await P.findOne({ _id: cid, mid }); if (!p) return r.status(404).json({ error: "Topilmadi" });
  r.json({ pages: p.pages, coins });
}));
// ================= TOZALASH SKANERI: bazada va R2 da egasiz qolgan narsalar =================
// qamrab oladi: bob sahifalari, manga muqovalari, reels videolari, yuklangan rasm va avatarlar. Yangi narsa qo'shilsa, SCAN_COLS ga yoki prefikslarga qo'shing.
async function scanOrphans(apply) {
  const rep = { pages: 0, reels: 0, comments: 0, files: 0, bytes: 0, skipped: 0, applied: !!apply, note: "" };
  const ms = await M.find({}, { projection: { chapters: 1 } }).toArray();
  if (!ms.length) { rep.note = "Mangalar bo'sh: xavfsizlik uchun to'xtatildi"; return rep; }
  const mids = new Set(ms.map(m => m._id)), have = new Set(); ms.forEach(m => (m.chapters || []).forEach(c => have.add(m._id + ":" + c.id)));
  const oP = (await P.find({}, { projection: { mid: 1 } }).toArray()).filter(d => !have.has(d.mid + ":" + d._id)), oR = (await RL.find({}, { projection: { mid: 1 } }).toArray()).filter(d => !mids.has(d.mid));
  const midArr = [...mids], cmFilter = { m: { $gt: 0, $nin: midArr } };
  rep.pages = oP.length; rep.reels = oR.length; rep.comments = await CM.countDocuments(cmFilter);
  const deadP = new Set(oP.map(d => d._id)), deadR = new Set(oR.map(d => d._id)); let orph = [];
  if (store && store.list) {
    const base = store.pub(""), rx = new RegExp(base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "([^\"\\s\\\\]+)", "g"), refs = new Set();
    const SCAN_COLS = [[M], [P, d => deadP.has(d._id)], [RL, d => deadR.has(d._id)], [A], [N], [G], [D], [C], [S], [SM], [SP], [U]].filter(x => x[0]);
    for (const [col, skip] of SCAN_COLS) for await (const d of col.find({})) { if (skip && skip(d)) continue; const j = JSON.stringify(d); let m; rx.lastIndex = 0; while ((m = rx.exec(j))) refs.add(m[1]); }
    if (!refs.size) { rep.note = "Havolalar topilmadi: xavfsizlik uchun to'xtatildi"; return rep; }
    const now = Date.now();
    for (const pre of ["p/", "u/", "r/", "av/"]) for (const o of await store.list(pre)) { if (refs.has(o.key)) continue; if (now - o.at < 864e5) { rep.skipped++; continue; } orph.push(o.key); rep.bytes += o.size; }
    rep.files = orph.length;
  }
  if (apply) {
    if (oP.length) await P.deleteMany({ _id: { $in: oP.map(d => d._id) } });
    if (oR.length) { await RL.deleteMany({ _id: { $in: [...deadR] } }); await CM.deleteMany({ r: { $in: [...deadR] } }); }
    if (rep.comments) await CM.deleteMany(cmFilter);
    if (orph.length) await store.del(orph);
  }
  return rep;
}
app.post("/api/admin/scan", adm(2), wrap(async (q, r) => r.json(await scanOrphans(!!(q.body || {}).apply))));
app.post("/api/read/:id", wrap(async (q, r) => { await M.updateOne({ _id: +q.params.id }, { $inc: { reads: 1 } }); L.insertOne({ m: +q.params.id, d: new Date() }).catch(() => {}); r.json({ ok: 1 }); }));

// --- Google orqali kirish (ilova -> sayt login.html -> animanxwa://login?code=...) ---
app.post("/api/auth/google", wrap(async (q, r) => { // login.html chaqiradi: Google access token + ilova yaratgan nonce
  const b = q.body || {}, at = str(b.token, 4000), n = str(b.n, 80);
  if (!at || !/^[\w-]{16,80}$/.test(n)) return r.status(400).json({ error: "So'rov noto'g'ri" });
  const g = await (await fetch("https://oauth2.googleapis.com/tokeninfo?access_token=" + encodeURIComponent(at))).json();
  if (!gok(g)) return r.status(401).json({ error: gbad(g) });
  const pr = await fetch("https://people.googleapis.com/v1/people/me?personFields=names,photos,emailAddresses,birthdays", { headers: { Authorization: "Bearer " + at } });
  const p = pr.ok ? await pr.json() : {};
  let bd = null; for (const x of p.birthdays || []) { const d = x.date; if (d && d.year && d.month && d.day) { bd = d.year + "-" + pad(d.month) + "-" + pad(d.day); if (x.metadata && x.metadata.source && x.metadata.source.type == "ACCOUNT") break; } }
  const name = str(((p.names || [])[0] || {}).displayName || g.email || "Foydalanuvchi", 80), pic = str(((p.photos || [])[0] || {}).url || "", 400);
  await G.updateOne({ _id: g.sub }, { $set: { email: str(g.email, 120), name, picture: pic, at: Date.now(), ...(bd ? { bd, bds: "google" } : {}) }, $setOnInsert: { first: Date.now() } }, { upsert: true });
  const code = crypto.randomBytes(4).toString("hex").toUpperCase();
  await GC.insertOne({ _id: code, sub: g.sub, n, exp: Date.now() + 18e4, at: new Date() });
  r.json({ code, hasBd: !!bd });
}));
const gout = (a, uid) => ({ token: sign({ g: a._id, bd: a.bd || null, exp: Date.now() + 90 * 864e5 }), uid, user: { name: a.name, email: a.email, picture: a.picture, bd: a.bd || null, bds: a.bds || "" } });
app.post("/api/auth/web", wrap(async (q, r) => { // sayt (zerion.uz) fikr yozish uchun: faqat ism/pochta/rasm, tug'ilgan sana so'ralmaydi
  const at = str((q.body || {}).token, 4000); if (!at) return r.status(400).json({ error: "So'rov noto'g'ri" });
  const g = await (await fetch("https://oauth2.googleapis.com/tokeninfo?access_token=" + encodeURIComponent(at))).json();
  if (!gok(g)) return r.status(401).json({ error: gbad(g) });
  const u = await (await fetch("https://www.googleapis.com/oauth2/v3/userinfo", { headers: { Authorization: "Bearer " + at } })).json().catch(() => ({}));
  await G.updateOne({ _id: g.sub }, { $set: { email: str(g.email, 120), name: str(u.name || g.email || "Foydalanuvchi", 80), picture: str(u.picture || "", 400), at: Date.now() }, $setOnInsert: { first: Date.now() } }, { upsert: true });
  const a = await G.findOne({ _id: g.sub });
  if (!a.uid) { a.uid = Array.from({ length: 23 }, (_, i) => String(i ? crypto.randomInt(10) : 1 + crypto.randomInt(9))).join(""); await G.updateOne({ _id: a._id }, { $set: { uid: a.uid } }); }
  r.json(gout(a, a.uid));
}));
app.get("/api/auth/cfg", (q, r) => r.set("Cache-Control", "no-cache").json({ gclient: GIDS[0] })); // sayt va ilova Client ID ni shu yerdan oladi: bir joyda o'zgartiriladi
async function bindUid(a, uid) { // akkaunt boshqa qurilmada ochilgan bo'lsa, o'sha ID ga o'tamiz va obuna yo'qolmasin
  if (a.uid && a.uid !== uid) {
    const [x, y] = await Promise.all([D.findOne({ _id: uid }), D.findOne({ _id: a.uid })]), pm = Math.max((x && x.premium) || 0, (y && y.premium) || 0);
    if (pm) await D.updateOne({ _id: a.uid }, { $set: { premium: pm } }, { upsert: true }); return a.uid;
  }
  if (!a.uid) await G.updateOne({ _id: a._id }, { $set: { uid } }); return uid;
}
app.post("/api/auth/tg/start", wrap(async (q, r) => { // ilova: Telegram orqali kirishni boshlaydi (bot tasdiqlaydi)
  const b = q.body || {}, n = str(b.n, 40).toLowerCase(), uid = str(b.uid, 40);
  if (!/^[a-f0-9]{16,40}$/.test(n) || !/^\d{10,40}$/.test(uid)) return r.status(400).json({ error: "So'rov noto'g'ri" });
  await GC.insertOne({ _id: "tg:" + n, uid, done: false, at: new Date() }); r.json({ ok: 1 });
}));
app.post("/api/auth/tg/poll", wrap(async (q, r) => {
  const n = str((q.body || {}).n, 40).toLowerCase(), d = await GC.findOne({ _id: "tg:" + n });
  if (!d) return r.status(404).json({ error: "Kirish so'rovi eskirgan. Qaytadan urinib ko'ring" });
  if (!d.done || !d.sub) return r.json({ wait: 1 });
  await GC.deleteOne({ _id: d._id }); const a = await G.findOne({ _id: d.sub }); if (!a) return r.status(400).json({ error: "Akkaunt topilmadi" });
  r.json(gout(a, await bindUid(a, d.uid)));
}));
// onlayn foydalanuvchilar: har 30 soniyada "ping"; 75 soniya ichida bo'lganlar sanaladi
const PING = new Map(); let PST = { t: 0, site: 0, app: 0, m: new Map() };
app.post("/api/ping", (q, r) => {
  const b = q.body || {}, c = String(b.c || "").slice(0, 40); if (!/^[\w-]{6,40}$/.test(c)) return r.json({});
  const now = Date.now(), mm = +b.m || 0; PING.set(c, { t: now, s: b.s === "site" ? "site" : "app", m: mm });
  if (now - PST.t > 5000) { const st = { t: now, site: 0, app: 0, m: new Map() }; for (const [k, v] of PING) { if (now - v.t > 75e3) { PING.delete(k); continue; } if (v.s === "site") st.site++; else st.app++; if (v.m) st.m.set(v.m, (st.m.get(v.m) || 0) + 1); } PST = st; }
  r.json({ site: PST.site, app: PST.app, mr: mm ? (PST.m.get(mm) || 1) : 0 });
});
app.post("/api/auth/exchange", wrap(async (q, r) => { // ilova kodni almashtiradi
  const b = q.body || {}, code = str(b.code, 20).toUpperCase().replace(/[^A-Z0-9]/g, ""), n = str(b.n, 80), uid = str(b.uid, 40);
  if (!/^\d{10,40}$/.test(uid)) return r.status(400).json({ error: "uid" });
  const c = await GC.findOneAndDelete({ _id: code, n });
  if (!c || c.exp < Date.now()) return r.status(400).json({ error: "Kod noto'g'ri yoki muddati tugagan. Qaytadan urinib ko'ring" });
  const a = await G.findOne({ _id: c.sub }); if (!a) return r.status(400).json({ error: "Akkaunt topilmadi" });
  let use = uid;
  if (a.uid && a.uid !== uid) { // akkaunt boshqa qurilmada ochilgan: o'sha ID ga o'tamiz, obuna (premium) yo'qolmasin
    use = a.uid; const [x, y] = await Promise.all([D.findOne({ _id: uid }), D.findOne({ _id: a.uid })]), pm = Math.max((x && x.premium) || 0, (y && y.premium) || 0);
    if (pm) await D.updateOne({ _id: a.uid }, { $set: { premium: pm } }, { upsert: true });
  } else if (!a.uid) await G.updateOne({ _id: a._id }, { $set: { uid } });
  r.json(gout(a, use));
}));
app.get("/api/auth/me", wrap(async (q, r) => { // tokenni yangilaydi va yoshni qaytaradi
  const t = gsess(q); if (!t || !t.g) return r.status(401).json({ error: "Sessiya tugadi" });
  const a = await G.findOne({ _id: t.g }); if (!a) return r.status(401).json({ error: "Akkaunt topilmadi" });
  r.json(gout(a, a.uid || ""));
}));
app.post("/api/auth/bd", wrap(async (q, r) => { // Google tug'ilgan sanani bermagan bo'lsa, bir marta qo'lda kiritiladi
  const t = gsess(q); if (!t || !t.g) return r.status(401).json({ error: "Avval Google orqali kiring" });
  const a = await G.findOne({ _id: t.g }); if (!a) return r.status(401).json({ error: "Akkaunt topilmadi" });
  if (a.bd) return r.status(400).json({ error: "Tug'ilgan sana allaqachon kiritilgan" });
  const bd = str((q.body || {}).bd, 10), ag = ageOf(bd); if (ag == null || ag < 3 || ag > 110) return r.status(400).json({ error: "Sana noto'g'ri" });
  a.bd = bd; a.bds = "manual"; await G.updateOne({ _id: a._id }, { $set: { bd, bds: "manual" } }); r.json(gout(a, a.uid || ""));
}));

app.put("/api/auth/data", wrap(async (q, r) => { // saqlanganlar, o'qilgan boblar, davom etish joyi: qurilmalar o'rtasida
  const t = gsess(q); if (!t || !t.g) return r.status(401).json({ error: "Avval Google orqali kiring" });
  const b = q.body || {}, a = await G.findOne({ _id: t.g }); if (!a) return r.status(401).json({ error: "Akkaunt topilmadi" });
  const old = a.data || {}, inS = b.saved && typeof b.saved === "object" ? b.saved : null, savT = num(b.savT);
  const useNew = inS && savT >= (old.savT || 0), saved = useNew ? inS : (old.saved || {});
  const rc = { ...(old.rc || {}) }; // o'qish joyi: har bob uchun yangisini saqlaymiz
  for (const m in (b.rc || {})) { rc[m] = { ...(rc[m] || {}) }; for (const c in b.rc[m]) { const x = b.rc[m][c], y = rc[m][c]; if (x && typeof x === "object" && (!y || num(x.t) >= num(y.t))) rc[m][c] = { f: num(x.f), p: num(x.p), t: num(x.t), d: x.d ? 1 : 0 }; } }
  const read = [...new Set([...(old.read || []), ...(Array.isArray(b.read) ? b.read.map(Number) : [])])].filter(Number.isFinite);
  const data = { saved, savT: useNew ? savT : (old.savT || 0), rc, read };
  if (JSON.stringify(data).length > 400000) return r.status(413).json({ error: "Ma'lumot juda katta" });
  await G.updateOne({ _id: a._id }, { $set: { data } }); r.json(data);
}));

// ================= FIKRLAR (komentlar): manga ostida (c=0) va har bir bob oxirida =================
const cmtRate = new Map(); // akkaunt -> vaqtlar (spamga qarshi)
const mgOK = async (q, mid) => { const mg = await M.findOne({ _id: mid }, { projection: { age: 1, chapters: 1 } }); if (!mg) return { e: [404, "Manga topilmadi"] }; if (mg.age >= 18 && !(viewer(q) >= 18)) return { e: [403, "Bu manga 18+"] }; return { mg }; };
const cmap = (x, t, cn) => ({ id: x._id, name: x.name, pic: x.pic || "", text: x.text, at: x.at, mine: !!(t && t.g && t.g === x.g), rc: cn ? (cn.get(x._id) || 0) : 0, p: x.p || "" });
app.get("/api/comments", wrap(async (q, r) => {
  const rid = String(q.query.r || ""), before = +q.query.before || Date.now() + 1e3, par = String(q.query.p || ""); let mid = +q.query.m, cid = +q.query.c || 0, filter;
  if (rid) { const rl = await RL.findOne({ _id: rid }, { projection: { mid: 1 } }); if (!rl) return r.status(404).json({ error: "Reels topilmadi" }); mid = rl.mid; filter = { r: rid }; } else filter = { m: mid, c: cid, r: { $exists: false } };
  const ok = await mgOK(q, mid); if (ok.e) return r.status(ok.e[0]).json({ error: ok.e[1] });
  const t = gsess(q); r.set("Cache-Control", "private, no-cache");
  if (par) { const rp = await CM.find({ ...filter, p: par }).sort({ at: 1 }).limit(100).toArray(); return r.json({ more: false, list: rp.map(x => cmap(x, t)) }); }
  const l = await CM.find({ ...filter, p: { $exists: false }, at: { $lt: before } }).sort({ at: -1 }).limit(21).toArray(), top = l.slice(0, 20);
  const cn = new Map((await CM.aggregate([{ $match: { p: { $in: top.map(x => x._id) } } }, { $group: { _id: "$p", n: { $sum: 1 } } }]).toArray()).map(x => [x._id, x.n]));
  r.json({ more: l.length > 20, list: top.map(x => cmap(x, t, cn)) });
}));
app.post("/api/comments", wrap(async (q, r) => {
  const t = gsess(q); if (!t || !t.g) return r.status(401).json({ error: "Fikr yozish uchun akkauntga kiring", need: "login" });
  const b = q.body || {}, rid = String(b.r || ""), text = str(b.text, 600).replace(/\s+\n/g, "\n").trim(); let mid = +b.m, cid = +b.c || 0, par = String(b.p || "");
  if (text.length < 2) return r.status(400).json({ error: "Fikr juda qisqa" });
  if (rid) { const rl = await RL.findOne({ _id: rid }, { projection: { mid: 1 } }); if (!rl) return r.status(404).json({ error: "Reels topilmadi" }); mid = rl.mid; cid = 0; }
  const ok = await mgOK(q, mid); if (ok.e) return r.status(ok.e[0]).json({ error: ok.e[1] });
  if (cid && !(ok.mg.chapters || []).some(x => x.id === cid)) return r.status(404).json({ error: "Bob topilmadi" });
  if (par) { const pc = await CM.findOne({ _id: par }); if (!pc || (rid ? pc.r !== rid : (pc.m !== mid || pc.c !== cid || pc.r))) return r.status(404).json({ error: "Javob beriladigan fikr topilmadi" }); par = pc.p || pc._id; } // javob faqat bir pog'ona
  const now = Date.now(), h = (cmtRate.get(t.g) || []).filter(x => now - x < 864e5);
  if (h.filter(x => now - x < 6e4).length >= 3 || h.length >= 60) return r.status(429).json({ error: "Juda tez-tez yozyapsiz, biroz kuting" });
  const a = await G.findOne({ _id: t.g }); if (!a) return r.status(401).json({ error: "Akkaunt topilmadi", need: "login" });
  const key = rid ? { r: rid } : { m: mid, c: cid };
  if (await CM.findOne({ g: t.g, ...key, text, at: { $gt: now - 3e5 } })) return r.status(400).json({ error: "Bu fikr allaqachon yuborilgan" });
  h.push(now); cmtRate.set(t.g, h);
  const doc = { _id: crypto.randomBytes(8).toString("hex"), m: rid ? 0 : mid, c: rid ? 0 : cid, ...(rid ? { r: rid } : {}), ...(par ? { p: par } : {}), g: t.g, name: str(a.name || "Foydalanuvchi", 40), pic: str(a.picture || "", 300), text, at: now };
  await CM.insertOne(doc); r.json(cmap(doc, t));
}));
app.delete("/api/comments/:id", wrap(async (q, r) => { // o'zining fikrini yoki admin istalganini o'chiradi
  const x = await CM.findOne({ _id: String(q.params.id) }); if (!x) return r.json({ ok: 1 });
  const a = verify((q.headers.authorization || "").replace(/^Bearer /, "")), t = gsess(q);
  if (!((a && a.lvl >= 1) || (t && t.g && t.g === x.g))) return r.status(403).json({ error: "Ruxsat yo'q" });
  await CM.deleteOne({ _id: x._id }); if (!x.p) await CM.deleteMany({ p: x._id }); r.json({ ok: 1 });
}));

// ================= REELS (qisqa videolar): har biri biror mangaga bog'langan =================
app.get("/api/v", (q, r) => r.json({ build: "2026-12-30", reels: true, replies: true })); // server yangilanganini tekshirish uchun
app.get("/api/reels", wrap(async (q, r) => { // tasodifiy tartib; ko'rilganlar (ex) qayta chiqmaydi
  const ex = String(q.query.ex || "").split(",").filter(x => /^[a-f0-9]{6,20}$/.test(x)).slice(0, 300);
  const l = await RL.aggregate([{ $match: { status: { $ne: "pending" }, _id: { $nin: ex } } }, { $sample: { size: 30 } }]).toArray();
  const ms = new Map((await M.find({ _id: { $in: [...new Set(l.map(x => x.mid))] } }, { projection: { age: 1, title: 1, type: 1, cover: 1 } }).toArray()).map(m => [m._id, m])), adult = viewer(q) >= 18;
  r.set("Cache-Control", "private, no-cache").json({ list: l.filter(x => ms.has(x.mid) && (adult || !(ms.get(x.mid).age >= 18))).map(x => { const m = ms.get(x.mid); return { id: x._id, mid: x.mid, src: x.src, title: x.title || "", text: x.text || "", likes: x.likes || 0, views: x.views || 0, at: x.at, mt: m.title, mty: m.type, cv: /^https:\/\//.test(m.cover || "") ? m.cover : "" }; }) });
}));
const premReq = async q => { // obunachimi? (akkaunt ID si yoki qurilma ID si bo'yicha)
  const t = gsess(q), ids = []; if (t && t.g) { const a = await G.findOne({ _id: t.g }); if (a && a.uid) ids.push(a.uid); }
  const xu = String(q.headers["x-uid"] || ""); if (/^\d{10,40}$/.test(xu)) ids.push(xu);
  for (const u of ids) { const d = await D.findOne({ _id: u }); if (d && d.premium > Date.now()) return true; } return false;
};
app.post("/api/reel/sign", wrap(async (q, r) => { // obunachi foydalanuvchi videoni to'g'ridan-to'g'ri R2 ga yuklaydi
  const t = gsess(q); if (!t || !t.g) return r.status(401).json({ error: "Avval akkauntga kiring", need: "login" });
  if (!(await premReq(q))) return r.status(403).json({ error: "Reels yuklash faqat obunachilar uchun", need: "vip" });
  if (!store || !store.sign) return r.status(400).json({ error: "R2 ulanmagan" });
  const ct = String((q.body || {}).type || "").split(";")[0].trim(), ext = { "video/mp4": "mp4", "video/webm": "webm" }[ct]; if (!ext) return r.status(400).json({ error: "Faqat MP4 yoki WebM" });
  const key = "r/u/" + crypto.randomBytes(10).toString("hex") + "." + ext; r.json({ url: await store.sign(key, ct), pub: store.pub(key) });
}));
app.post("/api/reel/user", wrap(async (q, r) => { // obunachi reels yuboradi: admin tasdiqlaguncha ko'rinmaydi
  const t = gsess(q); if (!t || !t.g) return r.status(401).json({ error: "Avval akkauntga kiring", need: "login" });
  if (!(await premReq(q))) return r.status(403).json({ error: "Reels yuklash faqat obunachilar uchun", need: "vip" });
  const b = q.body || {}, mid = +b.mid, src = str(b.src, 500);
  if (!store || !src.startsWith(store.pub(""))) return r.status(400).json({ error: "Video havolasi noto'g'ri" });
  if (!(await M.findOne({ _id: mid }, { projection: { _id: 1 } }))) return r.status(404).json({ error: "Manga topilmadi" });
  if ((await RL.countDocuments({ by: t.g, at: { $gt: Date.now() - 864e5 } })) >= 3) return r.status(429).json({ error: "Kuniga 3 tadan ortiq reels yuborib bo'lmaydi" });
  const a = await G.findOne({ _id: t.g }), id = crypto.randomBytes(6).toString("hex");
  await RL.insertOne({ _id: id, mid, src, title: str(b.title, 100), text: str(b.text, 300), likes: 0, views: 0, at: Date.now(), status: "pending", by: t.g, byname: str((a && a.name) || "", 40) }); r.json({ id, pending: true });
}));
app.get("/api/admin/reels/pending", adm(1), wrap(async (q, r) => {
  const l = await RL.find({ status: "pending" }).sort({ at: -1 }).limit(50).toArray(), ms = new Map((await M.find({ _id: { $in: l.map(x => x.mid) } }, { projection: { title: 1 } }).toArray()).map(m => [m._id, m.title]));
  r.json({ list: l.map(x => ({ id: x._id, mid: x.mid, mt: ms.get(x.mid) || "", src: x.src, title: x.title, text: x.text, by: x.byname || "", at: x.at })) });
}));
app.post("/api/admin/reel/:id/ok", adm(1), wrap(async (q, r) => { await RL.updateOne({ _id: String(q.params.id) }, { $set: { status: "ok", at: Date.now() } }); r.json({ ok: 1 }); }));
app.get("/api/reel/:id", wrap(async (q, r) => { // ulashilgan havola (zerion.uz/reels/<id>) va bot uchun
  const x = await RL.findOne({ _id: String(q.params.id) }); if (!x || x.status === "pending") return r.status(404).json({ error: "Reels topilmadi" });
  const m = await M.findOne({ _id: x.mid }, { projection: { title: 1, type: 1, cover: 1, age: 1 } }); if (!m) return r.status(404).json({ error: "Reels topilmadi" });
  if (m.age >= 18 && !(viewer(q) >= 18)) return r.status(403).json({ error: "Bu video 18+ foydalanuvchilar uchun" });
  r.json({ id: x._id, mid: x.mid, src: x.src, title: x.title || "", text: x.text || "", likes: x.likes || 0, views: x.views || 0, mt: m.title, mty: m.type, cv: /^https:\/\//.test(m.cover || "") ? m.cover : "" });
}));
app.get("/api/admin/reels", adm(1), wrap(async (q, r) => { // barcha reelslar (tahrirlash uchun)
  const l = await RL.find({}).sort({ at: -1 }).skip(+q.query.skip || 0).limit(30).toArray(), ms = new Map((await M.find({ _id: { $in: l.map(x => x.mid) } }, { projection: { title: 1 } }).toArray()).map(m => [m._id, m.title]));
  r.json({ list: l.map(x => ({ id: x._id, mid: x.mid, mt: ms.get(x.mid) || "?", src: x.src, title: x.title || "", text: x.text || "", status: x.status || "ok", by: x.byname || "", likes: x.likes || 0, views: x.views || 0, at: x.at })) });
}));
app.put("/api/admin/reel/:id", adm(1), wrap(async (q, r) => {
  const b = q.body || {}, set = {}; if (b.title !== undefined) set.title = str(b.title, 100); if (b.text !== undefined) set.text = str(b.text, 300);
  if (b.mid !== undefined) { if (!(await M.findOne({ _id: +b.mid }, { projection: { _id: 1 } }))) return r.status(404).json({ error: "Manga topilmadi" }); set.mid = +b.mid; }
  await RL.updateOne({ _id: String(q.params.id) }, { $set: set }); r.json({ ok: 1 });
}));
app.post("/api/reel/:id/view", wrap(async (q, r) => { await RL.updateOne({ _id: String(q.params.id) }, { $inc: { views: 1 } }); r.json({ ok: 1 }); }));
app.post("/api/reel/:id/like", wrap(async (q, r) => { await RL.updateOne({ _id: String(q.params.id) }, { $inc: { likes: (q.body || {}).on === false ? -1 : 1 } }); r.json({ ok: 1 }); }));
app.post("/api/admin/reel", adm(1), wrap(async (q, r) => {
  const b = q.body || {}, mid = +b.mid, src = str(b.src, 500);
  if (!/^https:\/\//.test(src)) return r.status(400).json({ error: "Video havolasi noto'g'ri" });
  if (!(await M.findOne({ _id: mid }, { projection: { _id: 1 } }))) return r.status(404).json({ error: "Manga topilmadi" });
  const id = crypto.randomBytes(6).toString("hex"); await RL.insertOne({ _id: id, mid, src, title: str(b.title, 100), text: str(b.text, 300), likes: 0, views: 0, at: Date.now() }); r.json({ id });
}));
app.delete("/api/admin/reel/:id", adm(1), wrap(async (q, r) => { const x = await RL.findOne({ _id: String(q.params.id) }); if (x) { await mediaDel([x.src]); await CM.deleteMany({ r: x._id }); } await RL.deleteOne({ _id: String(q.params.id) }); r.json({ ok: 1 }); }));

// --- admin kirish: parol serverda tekshiriladi ---
app.post("/api/auth", wrap(async (q, r) => {
  const f = fails.get(q.ip) || { n: 0, t: 0 };
  if (f.n >= 5 && Date.now() - f.t < 6e5) return r.status(429).json({ error: "Juda ko'p urinish. 10 daqiqadan keyin qayta urining." });
  const pw = (q.body || {}).password || "", lvl = same(pw, ADMIN_PASS_2) ? 2 : same(pw, ADMIN_PASS_1) ? 1 : 0;
  if (!lvl) { fails.set(q.ip, { n: f.n + 1, t: Date.now() }); return r.status(401).json({ error: "Kirish mumkin emas: parol noto'g'ri" }); }
  fails.delete(q.ip); r.json({ token: sign({ lvl, exp: Date.now() + 3650 * 864e5 }), lvl });
}));

// --- admin: manga va boblar ---
app.post("/api/admin/manga", admTr(1), wrap(async (q, r) => { const id = await nextId(), c = clean(q.body || {}); await M.insertOne({ _id: id, age: 0, ...c, ...(q.tr ? { owner: q.tr._id } : {}), reads: 0, chapters: [], at: Date.now() }); await learnGenres(c.genres, c.age || 0); r.json({ id }); }));
// janrlarni eslab qolish: yangi janr 18+ asarda paydo bo'lsa, faqat 18+ foydalanuvchilarga ko'rinadi
const learnGenres = async (gs, age) => {
  const d = await C.findOne({ _id: "genres" }), l = (d && d.list) || [], by = new Map(l.map(x => [x.g.toLowerCase(), x])); let ch = false;
  for (const g of gs || []) { const k = String(g).trim(); if (!k) continue; const x = by.get(k.toLowerCase());
    if (!x) { const o = { g: k, a: age >= 18 ? 18 : 0 }; l.push(o); by.set(k.toLowerCase(), o); ch = true; } else if (x.a >= 18 && !(age >= 18)) { x.a = 0; ch = true; } }
  if (ch) await C.updateOne({ _id: "genres" }, { $set: { list: l } }, { upsert: true });
};
const CPL = new Map(); // shikoyatlar: bitta IP dan daqiqasiga 1 ta
app.post("/api/complaint", wrap(async (q, r) => {
  const b = q.body || {}, text = str(b.text, 800).trim(), mg = await M.findOne({ _id: +b.mid || 0 }, { projection: { title: 1 } }), ip = String(q.headers["x-forwarded-for"] || q.ip).split(",")[0];
  if (!mg || text.length < 5) return r.status(400).json({ error: "Shikoyatni to'liqroq yozing" });
  if (Date.now() - (CPL.get(ip) || 0) < 60000) return r.status(429).json({ error: "Biroz kutib, qayta yuboring" });
  if (CPL.size > 5000) CPL.clear(); CPL.set(ip, Date.now());
  await C.updateOne({ _id: "shikoyat" }, { $push: { list: { $each: [{ mid: mg._id, text, at: Date.now() }], $slice: -500 } } }, { upsert: true });
  if (process.env.BOT_TOKEN) for (const a of new Set([...(process.env.TG_ADMINS || "").split(","), "7797502113"].map(x => x.trim()).filter(Boolean)))
    fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: a, text: `⚠️ Shikoyat: ${mg.title} (#${mg._id})\n\n${text}` }) }).catch(() => {});
  r.json({ ok: 1 });
}));
app.get("/api/genres", wrap(async (q, r) => { const d = await C.findOne({ _id: "genres" }), v = viewer(q); r.set("Cache-Control", "private, no-cache").json({ list: ((d && d.list) || []).filter(x => !(x.a >= 18) || v >= 18).map(x => x.g) }); }));
app.put("/api/admin/manga/:id", admTr(1), ownTr, wrap(async (q, r) => { const c = clean(q.body || {}); if (q.tr) delete c.off; await M.updateOne({ _id: +q.params.id }, { $set: c }); await learnGenres(c.genres, c.age === undefined ? (await M.findOne({ _id: +q.params.id }, { projection: { age: 1 } }) || {}).age : c.age); r.json({ ok: 1 }); }));
app.delete("/api/admin/manga/:id", admTr(1), ownTr, wrap(async (q, r) => {
  const id = +q.params.id, mg = await M.findOne({ _id: id }, { projection: { cover: 1, covers: 1 } }), pgs = await P.find({ mid: id }).toArray(), rls = await RL.find({ mid: id }).toArray();
  await mediaDel([].concat(...pgs.map(x => x.pages || []), mg && mg.cover ? [mg.cover] : [], (mg && mg.covers) || [], rls.map(x => x.src)));
  await M.deleteOne({ _id: id }); await P.deleteMany({ mid: id }); await N.deleteMany({ mid: id }); await RL.deleteMany({ mid: id }); await CM.deleteMany({ $or: [{ m: id }, { r: { $in: rls.map(x => x._id) } }] }); r.json({ ok: 1 });
}));
app.post("/api/admin/manga/:id/chapter", admTr(1), ownTr, wrap(async (q, r) => {
  const b = q.body || {}, mid = +q.params.id, cid = Date.now();
  const pages = (Array.isArray(b.pages) ? b.pages : []).slice(0, 2000).map(p => ({ u: str(p.u || p, 500), w: num(p.w), h: num(p.h) }));
  if (!pages.length) return r.status(400).json({ error: "Sahifalar yo'q" });
  const ch = { id: cid, num: num(b.num), ...(num(b.to) > num(b.num) ? { to: num(b.to) } : {}), vol: num(b.vol), season: num(b.season), title: str(b.title, 120), vip: b.vip ? 1 : 0, at: cid };
  const u = await M.updateOne({ _id: mid }, { $push: { chapters: ch } });
  if (!u.matchedCount) return r.status(404).json({ error: "Manga topilmadi" });
  await P.insertOne({ _id: cid, mid, pages }); notifyChapter(await M.findOne({ _id: mid }), ch); r.json({ id: cid });
}));

// --- bob tahrirlash/o'chirish, ko'rilgan, yoqtirish, reyting ---
app.put("/api/admin/manga/:id/chapter/:cid", admTr(1), ownTr, wrap(async (q, r) => {
  const mid = +q.params.id, cid = +q.params.cid, b = q.body || {}, set = {};
  if (b.num !== undefined) set["chapters.$.num"] = num(b.num);
  if (b.to !== undefined) set["chapters.$.to"] = num(b.to) > num(b.num) ? num(b.to) : 0;
  if (b.vol !== undefined) set["chapters.$.vol"] = num(b.vol);
  if (b.season !== undefined) set["chapters.$.season"] = num(b.season);
  if (b.title !== undefined) set["chapters.$.title"] = str(b.title, 120);
  if (b.vip !== undefined) set["chapters.$.vip"] = b.vip ? 1 : 0;
  if (Object.keys(set).length) { const u = await M.updateOne({ _id: mid, "chapters.id": cid }, { $set: set }); if (!u.matchedCount) return r.status(404).json({ error: "Bob topilmadi" }); }
  if (Array.isArray(b.pages)) {
    const pages = b.pages.slice(0, 2000).map(p => ({ u: str(p.u || p, 500), w: num(p.w), h: num(p.h) }));
    if (!pages.length) return r.status(400).json({ error: "Sahifalar yo'q" });
    await P.updateOne({ _id: cid }, { $set: { pages, mid } }, { upsert: true });
  }
  r.json({ ok: 1 });
}));
app.delete("/api/admin/manga/:id/chapter/:cid", admTr(1), ownTr, wrap(async (q, r) => {
  const mid = +q.params.id, cid = +q.params.cid, mg = await M.findOne({ _id: mid }), ch = mg && (mg.chapters || []).find(c => c.id == cid);
  const pg0 = await P.findOne({ _id: cid }); if (pg0) await mediaDel(pg0.pages); await CM.deleteMany({ m: mid, c: cid });
  await M.updateOne({ _id: mid }, { $pull: { chapters: { id: cid } } }); await P.deleteOne({ _id: cid });
  if (ch) await N.deleteMany({ mid, num: ch.num, kind: "chap" }); r.json({ ok: 1 });
}));
app.post("/api/read/:id/:cid", wrap(async (q, r) => { await M.updateOne({ _id: +q.params.id, "chapters.id": +q.params.cid }, { $inc: { reads: 1, "chapters.$.views": 1 } }); L.insertOne({ m: +q.params.id, d: new Date() }).catch(() => {}); r.json({ ok: 1 }); }));
app.post("/api/like/:id/:cid", wrap(async (q, r) => { const d = (q.body || {}).d == -1 ? -1 : 1; await M.updateOne({ _id: +q.params.id, "chapters.id": +q.params.cid }, { $inc: { "chapters.$.likes": d } }); r.json({ ok: 1 }); }));
app.post("/api/rate/:id", wrap(async (q, r) => {
  const id = +q.params.id, b = q.body || {}, uid = str(b.uid, 40), v = Math.min(10, Math.max(1, num(b.v)));
  if (!/^\d{10,40}$/.test(uid)) return r.status(400).json({ error: "uid" });
  await R.updateOne({ _id: id + ":" + uid }, { $set: { mid: id, v } }, { upsert: true });
  const a = (await R.aggregate([{ $match: { mid: id } }, { $group: { _id: null, avg: { $avg: "$v" }, n: { $sum: 1 } } }]).toArray())[0] || { avg: 0, n: 0 };
  await M.updateOne({ _id: id }, { $set: { rating: Math.round(a.avg * 10) / 10, rc: a.n } }); r.json({ rating: a.avg, rc: a.n });
}));

// --- baza (Cloudinary): ko'rish 1-darajadan, qo'shish/o'chirish faqat 2-darajadan ---
app.get("/api/admin/baza", admTr(1), wrap(async (q, r) => r.json({ list: q.tr ? [] : await bz(), r2: !!store })));
const EXT = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "video/mp4": "mp4", "video/webm": "webm" };
app.post("/api/admin/sign", admTr(1), wrap(async (q, r) => { // katta fayllar (reels, PDF) brauzer/ilovadan to'g'ridan-to'g'ri R2 ga yuklanadi, Render orqali o'tmaydi
  if (!store || !store.sign) return r.status(400).json({ error: "R2 ulanmagan" });
  const ct = String((q.body || {}).type || "").split(";")[0].trim(), ext = EXT[ct]; if (!ext) return r.status(400).json({ error: "Fayl turi qabul qilinmaydi: " + (ct || "noma'lum") });
  const key = "u/" + new Date().toISOString().slice(0, 7) + "/" + crypto.randomBytes(8).toString("hex") + "." + ext;
  r.json({ url: await store.sign(key, ct), pub: store.pub(key) });
}));
app.post("/api/admin/up", admTr(1), express.raw({ type: () => true, limit: "40mb" }), wrap(async (q, r) => { // ilovadan yuklash: server R2 ga yozadi
  if (!store) return r.status(400).json({ error: "R2 ulanmagan (Render o'zgaruvchilarini tekshiring)" });
  const ct = String(q.headers["content-type"] || "").split(";")[0].trim(), ext = EXT[ct];
  if (!ext || !Buffer.isBuffer(q.body) || !q.body.length) return r.status(400).json({ error: "Fayl turi qabul qilinmaydi: " + (ct || "noma'lum") });
  r.json({ url: await store.put("u/" + new Date().toISOString().slice(0, 7) + "/" + crypto.randomBytes(8).toString("hex") + "." + ext, q.body, ct) });
}));
app.post("/api/admin/baza", adm(2), wrap(async (q, r) => {
  const c = str((q.body || {}).cloud, 80).trim(), p = str((q.body || {}).preset, 80).trim();
  if (!c || !p) return r.status(400).json({ error: "Ikkala maydonni to'ldiring" });
  await C.updateOne({ _id: "baza" }, { $push: { list: { cloud: c, preset: p } } }, { upsert: true }); r.json({ list: await bz() });
}));
app.delete("/api/admin/baza/:i", adm(2), wrap(async (q, r) => { const l = await bz(); l.splice(+q.params.i, 1); await C.updateOne({ _id: "baza" }, { $set: { list: l } }, { upsert: true }); r.json({ list: l }); }));

// --- ilova versiyasi (eski versiyalarni to'xtatish) ---
app.get("/api/version", wrap(async (q, r) => { const v = (await C.findOne({ _id: "app" })) || {}; r.json({ min: v.min || 0, url: v.url || "", block: v.block !== false }); }));
app.post("/api/admin/version", adm(2), wrap(async (q, r) => { const b = q.body || {}; const old = (await C.findOne({ _id: "app" })) || {}, set = { min: num(b.min), url: str(b.url, 500) }; if (set.min !== (old.min || 0)) set.relAt = Date.now(); await C.updateOne({ _id: "app" }, { $set: set }, { upsert: true }); r.json({ ok: 1 }); }));

// --- reklama va obuna (premium) ---
const oid = s => { try { return new ObjectId(String(s)); } catch (e) { return null; } };
app.get("/api/ads", wrap(async (q, r) => r.json((await A.find({ active: { $ne: false } }).sort({ at: -1 }).toArray()).map(a => ({ id: String(a._id), kind: a.kind, media: a.media, src: a.src, title: a.title, text: a.text, url: a.url })))));
app.post("/api/ad/:id/:ev", wrap(async (q, r) => { const id = oid(q.params.id); if (id) await A.updateOne({ _id: id }, { $inc: { [q.params.ev == "click" ? "clicks" : "views"]: 1 } }); r.json({ ok: 1 }); }));
app.get("/api/admin/ads", adm(1), wrap(async (q, r) => r.json((await A.find({}).sort({ at: -1 }).toArray()).map(a => ({ ...a, id: String(a._id), _id: undefined })))));
app.post("/api/admin/ad", adm(1), wrap(async (q, r) => {
  const b = q.body || {}; if (!/^https?:\/\//.test(b.src || "")) return r.status(400).json({ error: "Rasm yoki video kerak" });
  await A.insertOne({ at: Date.now(), kind: b.kind == "full" ? "full" : "small", media: b.media == "video" ? "video" : "image", src: str(b.src, 500), title: str(b.title, 80), text: str(b.text, 160), url: str(b.url, 500), active: true, views: 0, clicks: 0 }); r.json({ ok: 1 });
}));
app.put("/api/admin/ad/:id", adm(1), wrap(async (q, r) => { const id = oid(q.params.id); if (id) await A.updateOne({ _id: id }, { $set: { active: !!(q.body || {}).active } }); r.json({ ok: 1 }); }));
app.delete("/api/admin/ad/:id", adm(1), wrap(async (q, r) => { const id = oid(q.params.id); if (id) await A.deleteOne({ _id: id }); r.json({ ok: 1 }); }));
app.get("/api/me", wrap(async (q, r) => { const d = await D.findOne({ _id: str(q.query.uid, 40) }), t = gsess(q), a = t && t.g ? await G.findOne({ _id: t.g }) : null; r.json({ premium: Math.max((d && d.premium) || 0, (a && a.sub && a.sub.until) || 0) }); }));
app.post("/api/admin/premium", adm(2), wrap(async (q, r) => {
  const b = q.body || {}, id = str(b.uid, 40).replace(/\s/g, ""), days = Math.max(0, num(b.days)); if (!/^\d{10,40}$/.test(id)) return r.status(400).json({ error: "ID noto'g'ri" });
  const d = await D.findOne({ _id: id }), from = Math.max(Date.now(), (d && d.premium) || 0);
  await D.updateOne({ _id: id }, { $set: { premium: days ? from + days * 864e5 : 0 } }, { upsert: true }); r.json({ ok: 1 });
}));
app.get("/api/admin/stats", adm(1), wrap(async (q, r) => {
  const now = Date.now(), day = 864e5, ap = (await C.findOne({ _id: "app" })) || {}, rel = ap.relAt || 0;
  const [total, dau, wau, mau, since, mangaN, agg] = await Promise.all([D.countDocuments({}), D.countDocuments({ at: { $gt: now - day } }), D.countDocuments({ at: { $gt: now - 7 * day } }), D.countDocuments({ at: { $gt: now - 30 * day } }), D.countDocuments({ first: { $gt: rel } }), M.countDocuments({}), M.aggregate([{ $group: { _id: null, r: { $sum: "$reads" }, c: { $sum: { $size: { $ifNull: ["$chapters", []] } } } } }]).toArray()]);
  const builds = await D.aggregate([{ $group: { _id: "$build", n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 6 }]).toArray();
  const d0 = new Date(), from = { month: new Date(d0.getFullYear(), d0.getMonth(), 1), year: new Date(d0.getFullYear(), 0, 1) }[q.query.range] || new Date(0);
  const g = await L.aggregate([{ $match: { d: { $gte: from } } }, { $group: { _id: "$m", n: { $sum: 1 } } }, { $sort: { n: -1 } }]).toArray();
  const mgs = await M.find({ _id: { $in: g.map(x => x._id) } }).project({ title: 1, genres: 1 }).toArray(), by = Object.fromEntries(mgs.map(m => [m._id, m])), genres = {};
  g.forEach(x => ((by[x._id] || {}).genres || []).forEach(t => { genres[t] = (genres[t] || 0) + x.n; }));
  r.json({ users: { total, dau, wau, mau, since, relAt: rel }, builds: builds.map(b => ({ b: b._id || 0, n: b.n })), totals: { manga: mangaN, reads: (agg[0] || {}).r || 0, chapters: (agg[0] || {}).c || 0 },
    top: g.slice(0, 10).map(x => ({ id: x._id, title: (by[x._id] || {}).title || "?", n: x.n })), genres: Object.entries(genres).sort((a, b) => b[1] - a[1]).slice(0, 10).map(x => ({ g: x[0], n: x[1] })) });
}));
app.post("/api/admin/shield", adm(2), wrap(async (q, r) => { await C.updateOne({ _id: "app" }, { $set: { block: !!(q.body || {}).on } }, { upsert: true }); r.json({ ok: 1 }); }));

// --- Push (Firebase Cloud Messaging, HTTP v1). FIREBASE_KEY = xizmat hisobi JSON fayli matni ---
let FK = null; try { FK = JSON.parse(process.env.FIREBASE_KEY || ""); } catch (e) { if (process.env.FIREBASE_KEY) console.error("FIREBASE_KEY o'qilmadi (JSON emas)"); }
const slug = t => String(t).toLowerCase().replace(/[ʻ'’‘`]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
let gtok = { v: "", exp: 0 };
async function gtoken() {
  if (gtok.v && Date.now() < gtok.exp - 6e4) return gtok.v;
  const now = Math.floor(Date.now() / 1000), b64 = o => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = b64({ alg: "RS256", typ: "JWT" }), claim = b64({ iss: FK.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 });
  const sig = crypto.createSign("RSA-SHA256").update(head + "." + claim).sign(FK.private_key, "base64url");
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "grant_type=" + encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer") + "&assertion=" + head + "." + claim + "." + sig });
  const j = await r.json(); if (!j.access_token) throw Error("Google token xatosi: " + (j.error_description || j.error));
  gtok = { v: j.access_token, exp: Date.now() + j.expires_in * 1000 }; return gtok.v;
}
async function push(list, msg) {
  const out = { ok: 0, err: [] };
  if (!FK || !list.length) return out;
  let at; try { at = await gtoken(); } catch (e) { out.err.push(e.message); console.error(e.message); return out; }
  const url = `https://fcm.googleapis.com/v1/projects/${FK.project_id}/messages:send`;
  for (let i = 0; i < list.length; i += 10) await Promise.all(list.slice(i, i + 10).map(async t => {
    try {
      const r = await fetch(url, { method: "POST", headers: { Authorization: "Bearer " + at, "Content-Type": "application/json" }, body: JSON.stringify({ message: { token: t.token, notification: { title: msg.title || "AniManxwa", body: msg.body || "", ...(msg.image ? { image: msg.image } : {}) }, data: { url: msg.url || "" }, android: { priority: "HIGH", notification: { channel_id: "default", color: "#e11d2e", icon: "ic_stat" } } } }) });
      if (r.ok) return out.ok++;
      const j = await r.json().catch(() => ({})), e = j.error || {};
      out.err.push((e.status || r.status) + ": " + (e.message || ""));
      if (e.status == "NOT_FOUND") D.updateOne({ _id: t._id }, { $unset: { token: "" } }).catch(() => {});
    } catch (e) { out.err.push(e.message); }
  }));
  if (out.err.length) console.error("FCM xatolari:", out.err.slice(0, 3));
  return out;
}
const pushAll = async msg => push(await D.find({ token: { $exists: true, $ne: "" } }).project({ token: 1 }).toArray(), msg);
const pushSaved = async (mid, msg) => push(await D.find({ saved: mid, token: { $exists: true, $ne: "" } }).project({ token: 1 }).toArray(), msg);
app.post("/api/admin/pushtest", adm(1), wrap(async (q, r) => {
  if (!FK) return r.status(400).json({ error: "Render'da FIREBASE_KEY yozilmagan" });
  const dv = await D.findOne({ _id: str((q.body || {}).uid, 40) });
  if (!dv || !dv.token) return r.status(400).json({ error: "Bu telefonning tokeni serverga kelmagan: ruxsat berilganmi va ilova google-services.json bilan yig'ilganmi?" });
  const res = await push([{ _id: dv._id, token: dv.token }], { title: "AniManxwa", body: "Sinov bildirishnomasi ✓" });
  if (!res.ok) return r.status(500).json({ error: "FCM: " + (res.err[0] || "noma'lum xato") });
  r.json({ ok: 1 });
}));

// --- bildirishnomalar: qo'lda (admin) va avtomatik (saqlangan mangaga yangi bob) ---
let db0 = null, chapterHook = null; // bot.js ulangach to'ldiriladi: kanal/guruh postlari uchun
const notifyChapter = (mg, ch) => { if (mg && mg.off) return;
  if (chapterHook) try { chapterHook(mg, ch); } catch (e) { console.error("chapterHook:", e.message); }
  else db0.collection("chq").insertOne({ mid: mg._id, ch, at: Date.now() }).catch(e => console.error("navbat:", e.message)); // bot boshqa serverda: kanal posti navbatga
  N.insertOne({ at: Date.now(), kind: "chap", to: "saved", mid: mg._id, title: mg.title, type: mg.type, num: ch.num }).catch(e => console.error("notif:", e.message));
  pushSaved(mg._id, { title: mg.title, body: `${mg.type}ni yangi bobi chiqdi · ${ch.nums && ch.nums.length > 1 ? ch.nums[0] + "-" + ch.num : ch.num}-bob chiqdi ✓`, image: /^https?:/.test(mg.cover || "") ? mg.cover : "", url: `animanxwa://${mg.type.toLowerCase()}/${slug(mg.title) || mg._id}/${ch.num}` }).catch(e => console.error("push:", e.message));
};
app.post("/api/dev", wrap(async (q, r) => {
  const b = q.body || {}, id = str(b.uid, 40); if (!/^\d{10,40}$/.test(id)) return r.status(400).json({ error: "uid" });
  await D.updateOne({ _id: id }, { $set: { saved: (Array.isArray(b.saved) ? b.saved : []).slice(0, 500).map(Number).filter(Number.isFinite), at: Date.now(), build: num(b.build), ...(typeof b.token == "string" && b.token.length > 20 ? { token: str(b.token, 400) } : {}) }, $setOnInsert: { first: Date.now() } }, { upsert: true }); r.json({ ok: 1 });
}));
app.post("/api/admin/coins/give", adm(2), wrap(async (q, r) => { const b = q.body || {}; try { r.json(await require("./tanga")(db0, b.uid, b.n)); } catch (e) { r.status(400).json({ error: e.message }); } }));
app.get("/api/notif", wrap(async (q, r) => {
  const dv = await D.findOne({ _id: str(q.query.uid, 40) }), sv = dv ? dv.saved : [];
  r.json((await N.find({ $or: [{ to: "all" }, { to: str(q.query.uid, 40) || "-" }, { to: "saved", mid: { $in: sv } }] }).sort({ at: -1 }).limit(30).toArray()).map(n => ({ ...n, id: String(n._id), _id: undefined })));
}));
app.post("/api/admin/notify", adm(1), wrap(async (q, r) => {
  const b = q.body || {}; if (!str(b.title, 120).trim() && !str(b.body, 1000).trim()) return r.status(400).json({ error: "Matn yozing" });
  await N.insertOne({ at: Date.now(), kind: "msg", to: "all", title: str(b.title, 120), body: str(b.body, 1000), image: str(b.image, 500), btn: b.btnText && b.btnUrl ? { t: str(b.btnText, 40), u: str(b.btnUrl, 500) } : null });
  pushAll({ title: str(b.title, 120), body: str(b.body, 1000), image: /^https?:/.test(b.image || "") ? str(b.image, 500) : "", url: /^animanxwa:/i.test(b.btnUrl || "") ? str(b.btnUrl, 500) : "" }).catch(e => console.error("push:", e.message)); r.json({ ok: 1 });
}));

// ================= CREATOR SAYT: ko'p saytli tizim =================
const GIDS = (process.env.GOOGLE_CLIENT_ID || "830480285485-ibe59dd1ccljb8lee1kscrfcehps11kp.apps.googleusercontent.com").split(",").map(x => x.trim()).filter(Boolean), GCID = GIDS[0]; // bir nechta ID vergul bilan berilishi mumkin
const gok = g => !!g.sub && (GIDS.includes(g.aud) || GIDS.includes(g.azp));
const gbad = g => "Google tekshiruvi o'tmadi (token: " + String(g.aud || g.azp || g.error_description || g.error || "?").slice(0, 14) + "…, server: " + GIDS[0].slice(0, 14) + "…). Render'dagi GOOGLE_CLIENT_ID ni tekshiring.";
const sauth = (q, r, n) => { const t = verify((q.headers.authorization || "").replace(/^Bearer /, "")); if (!t || !t.u) return r.status(401).json({ error: "Avval Google orqali kiring" }); q.uid = t.u; n(); };
const findSite = (q, r, n, mine) => S.findOne({ _id: String(q.params.slug).toLowerCase() }).then(s => {
  if (!s) return r.status(404).json({ error: "Sayt topilmadi" });
  if (mine && s.owner !== q.uid) return r.status(403).json({ error: "Bu sayt sizniki emas" });
  q.site = s; n();
}).catch(() => r.status(500).json({ error: "Server xatosi" }));
const pub = (q, r, n) => findSite(q, r, n, false), own = (q, r, n) => findSite(q, r, n, true);
const sdoc = m => ({ ...m, id: String(m._id), _id: undefined, site: undefined });
const DEFCFG = { accent: "#7c5cff", sections: [{ k: "search", on: true }, { k: "carousel", on: true }, { k: "top", on: true }, { k: "fresh", on: true }, { k: "all", on: true }], items: [{ t: "Obuna olish", u: "https://telegram.me/Shadow_Sxi" }, { t: "Qo'llab-quvvatlash", u: "https://telegram.me/Shadow_Sxi" }] };
const mySites = async uid => (await S.find({ owner: uid }).project({ title: 1, slug: 1 }).toArray()).map(x => ({ slug: x.slug, title: x.title }));

app.post("/api/s/auth", wrap(async (q, r) => {
  const cr = str((q.body || {}).credential, 4000); if (!cr) return r.status(400).json({ error: "Token yo'q" });
  const g = await (await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(cr))).json();
  if (g.aud !== GCID || !g.sub || String(g.email_verified) !== "true") return r.status(401).json({ error: "Google tekshiruvi o'tmadi" });
  await U.updateOne({ _id: g.sub }, { $set: { email: g.email, name: g.name || "", picture: g.picture || "", at: Date.now() } }, { upsert: true });
  r.json({ token: sign({ u: g.sub, exp: Date.now() + 30 * 864e5 }), user: { email: g.email, name: g.name, picture: g.picture }, sites: await mySites(g.sub) });
}));
app.get("/api/s/mine", sauth, wrap(async (q, r) => r.json(await mySites(q.uid))));
app.post("/api/s/create", sauth, wrap(async (q, r) => {
  const b = q.body || {}, name = str(b.name, 40).trim(), slug = name.replace(/['ʻ’‘`]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const cloud = str(b.cloud, 80).trim(), own = str(b.ownPreset, 80).trim(), plat = str(b.platPreset, 80).trim();
  if (slug.length < 3) return r.status(400).json({ error: "Sayt nomi kamida 3 ta lotin harf yoki raqamdan iborat bo'lsin" });
  if (["site", "sayt", "admin", "api", "new", "yangi", "login", "app"].includes(slug.toLowerCase())) return r.status(400).json({ error: "Bu nom band" });
  if (!cloud || !own || !plat) return r.status(400).json({ error: "Cloudinary ma'lumotlarini to'liq kiriting" });
  if (b.agree !== true) return r.status(400).json({ error: "Rozilik belgisini qo'ying" });
  if (await S.countDocuments({ owner: q.uid }) >= 3) return r.status(400).json({ error: "Bitta hisobda 3 tagacha sayt bo'lishi mumkin" });
  const u = await U.findOne({ _id: q.uid });
  try { await S.insertOne({ _id: slug.toLowerCase(), slug, title: name, owner: q.uid, email: u && u.email, bases: [{ cloud, preset: own, share: false }, { cloud, preset: plat, share: true }], cfg: DEFCFG, at: Date.now() }); }
  catch (e) { return r.status(409).json({ error: "Bu nomli sayt allaqachon bor" }); }
  await C.updateOne({ _id: "baza" }, { $push: { list: { cloud, preset: plat, site: slug } } }, { upsert: true });
  r.json({ slug });
}));
app.get("/api/s/:slug", pub, (q, r) => r.json({ slug: q.site.slug, title: q.site.title, cfg: q.site.cfg || DEFCFG }));
app.get("/api/s/:slug/manga", pub, wrap(async (q, r) => r.json((await SM.find({ site: q.site._id }).sort({ at: -1 }).toArray()).map(sdoc))));
app.get("/api/s/:slug/chapter/:cid", pub, wrap(async (q, r) => { const p = await SP.findOne({ _id: +q.params.cid, site: q.site._id }); if (!p) return r.status(404).json({ error: "Topilmadi" }); r.json({ pages: p.pages }); }));
app.post("/api/s/:slug/read/:mid/:cid", pub, wrap(async (q, r) => { const id = oid(q.params.mid); if (id) await SM.updateOne({ _id: id, site: q.site._id, "chapters.id": +q.params.cid }, { $inc: { reads: 1, "chapters.$.views": 1 } }); r.json({ ok: 1 }); }));
app.post("/api/s/:slug/rate/:mid", pub, wrap(async (q, r) => {
  const id = oid(q.params.mid), b = q.body || {}, uid = str(b.uid, 40), v = Math.min(10, Math.max(1, num(b.v)));
  if (!id || !/^\d{10,40}$/.test(uid)) return r.status(400).json({ error: "so'rov noto'g'ri" });
  await SR.updateOne({ _id: q.params.mid + ":" + uid }, { $set: { mid: q.params.mid, v } }, { upsert: true });
  const a = (await SR.aggregate([{ $match: { mid: q.params.mid } }, { $group: { _id: null, avg: { $avg: "$v" }, n: { $sum: 1 } } }]).toArray())[0] || { avg: 0, n: 0 };
  await SM.updateOne({ _id: id, site: q.site._id }, { $set: { rating: Math.round(a.avg * 10) / 10, rc: a.n } }); r.json({ ok: 1 });
}));
app.put("/api/s/:slug/cfg", sauth, own, wrap(async (q, r) => {
  const b = q.body || {}, c = b.cfg || {}, keys = ["search", "carousel", "top", "fresh", "all"];
  const sections = (Array.isArray(c.sections) ? c.sections : []).filter(x => keys.includes(x.k)).map(x => ({ k: x.k, on: !!x.on }));
  keys.forEach(k => { if (!sections.find(x => x.k == k)) sections.push({ k, on: true }); });
  await S.updateOne({ _id: q.site._id }, { $set: { title: str(b.title || q.site.title, 40), cfg: { accent: /^#[0-9a-f]{6}$/i.test(c.accent) ? c.accent : "#7c5cff", sections, items: (Array.isArray(c.items) ? c.items : []).slice(0, 6).map(x => ({ t: str(x.t, 40), u: str(x.u, 300) })).filter(x => x.t) } } }); r.json({ ok: 1 });
}));
app.get("/api/s/:slug/bases", sauth, own, (q, r) => r.json({ list: q.site.bases || [] }));
app.post("/api/s/:slug/bases", sauth, own, wrap(async (q, r) => {
  const b = q.body || {}, cloud = str(b.cloud, 80).trim(), preset = str(b.preset, 80).trim(), share = !!b.share;
  if (!cloud || !preset) return r.status(400).json({ error: "Ikkala maydonni to'ldiring" });
  await S.updateOne({ _id: q.site._id }, { $push: { bases: { cloud, preset, share } } });
  if (share) await C.updateOne({ _id: "baza" }, { $push: { list: { cloud, preset, site: q.site.slug } } }, { upsert: true }); r.json({ ok: 1 });
}));
app.delete("/api/s/:slug/bases/:i", sauth, own, wrap(async (q, r) => {
  const l = q.site.bases || [], b = l[+q.params.i]; if (!b) return r.status(404).json({ error: "Topilmadi" }); l.splice(+q.params.i, 1);
  await S.updateOne({ _id: q.site._id }, { $set: { bases: l } });
  if (b.share) await C.updateOne({ _id: "baza" }, { $pull: { list: { cloud: b.cloud, preset: b.preset, site: q.site.slug } } }); r.json({ ok: 1 });
}));
app.post("/api/s/:slug/manga", sauth, own, wrap(async (q, r) => { const x = await SM.insertOne({ site: q.site._id, at: Date.now(), ...clean(q.body || {}), reads: 0, chapters: [] }); r.json({ id: String(x.insertedId) }); }));
app.put("/api/s/:slug/manga/:id", sauth, own, wrap(async (q, r) => { const id = oid(q.params.id); if (id) await SM.updateOne({ _id: id, site: q.site._id }, { $set: clean(q.body || {}) }); r.json({ ok: 1 }); }));
app.delete("/api/s/:slug/manga/:id", sauth, own, wrap(async (q, r) => { const id = oid(q.params.id); if (id) { await SM.deleteOne({ _id: id, site: q.site._id }); await SP.deleteMany({ mid: String(id), site: q.site._id }); } r.json({ ok: 1 }); }));
app.post("/api/s/:slug/manga/:id/chapter", sauth, own, wrap(async (q, r) => {
  const b = q.body || {}, id = oid(q.params.id), cid = Date.now(), pages = (Array.isArray(b.pages) ? b.pages : []).slice(0, 2000).map(p => ({ u: str(p.u || p, 500), w: num(p.w), h: num(p.h) }));
  if (!id || !pages.length) return r.status(400).json({ error: "Sahifalar yo'q" });
  const u = await SM.updateOne({ _id: id, site: q.site._id }, { $push: { chapters: { id: cid, num: num(b.num), title: str(b.title, 120), at: cid } } });
  if (!u.matchedCount) return r.status(404).json({ error: "Manga topilmadi" });
  await SP.insertOne({ _id: cid, site: q.site._id, mid: String(id), pages }); r.json({ id: cid });
}));
app.delete("/api/s/:slug/manga/:id/chapter/:cid", sauth, own, wrap(async (q, r) => { const id = oid(q.params.id), cid = +q.params.cid; if (id) { await SM.updateOne({ _id: id, site: q.site._id }, { $pull: { chapters: { id: cid } } }); await SP.deleteOne({ _id: cid, site: q.site._id }); } r.json({ ok: 1 }); }));

app.use((e, q, r, n) => r.status(400).json({ error: "Noto'g'ri so'rov" }));
MongoClient.connect(MONGODB_URI).then(async c => {
  const d = c.db("animanxwa"); db0 = d; M = d.collection("manga"); P = d.collection("pages"); C = d.collection("cfg"); N = d.collection("notif"); D = d.collection("dev"); R = d.collection("rates"); A = d.collection("ads"); U = d.collection("users"); S = d.collection("sites"); SM = d.collection("smanga"); SP = d.collection("spages"); SR = d.collection("srates"); L = d.collection("rlog"); G = d.collection("acc"); GC = d.collection("acode"); CM = d.collection("cmt"); RL = d.collection("reels"); CM.createIndex({ m: 1, c: 1, at: -1 }).catch(() => {}); CM.createIndex({ r: 1, at: -1 }).catch(() => {}); GC.createIndex({ at: 1 }, { expireAfterSeconds: 900 }).catch(() => {}); L.createIndex({ d: 1 }, { expireAfterSeconds: 34000000 }).catch(() => {});
  try { await C.updateOne({ _id: "sinov" }, { $set: { t: Date.now() } }, { upsert: true }); await C.deleteOne({ _id: "sinov" }); console.log("MongoDB yozish sinovi: OK"); }
  catch (e) { console.error("MongoDB yozish sinovi XATO. Atlas > Database Access > foydalanuvchiga 'Read and write to any database' huquqini bering:", e.message); }
  if (BOT_ENABLED) {
    try { const bt = require("./bot")({ app, M, P, bz, notifyChapter, D, C, G, db: d, store }); if (bt && bt.onChapter) chapterHook = bt.onChapter; }
    catch (e) { console.error("Bot yuklanmadi (API ishlayveradi):", e.message); if (BOT_ONLY) process.exit(1); }
  } else console.log("BOT_ENABLED=false: bu xizmatda Telegram bot o'chirilgan");
  // Render'da qo'shilgan boblarni Railway'dagi bot navbatdan olib, kanallarga joylaydi
  if (BOT_ONLY && chapterHook) setInterval(async () => {
    try { let x; while ((x = await d.collection("chq").findOneAndDelete({}))) { const mg = await M.findOne({ _id: x.mid }); if (mg) chapterHook(mg, x.ch); } }
    catch (e) { console.error("navbat:", e.message); }
  }, 30000);
  let lastCoinPush = "";
  if (!BOT_ONLY) setInterval(async () => { // har soat boshida (Toshkent vaqti) eslatma; soat 9:00 da "bir soatdan keyin yonadi" ogohlantirishi
    try {
      const t = new Date(Date.now() + TZ), h = t.getUTCHours(), mi = t.getUTCMinutes(), key = cycOf(Date.now()) + ":" + h; if (mi !== 0 || key === lastCoinPush) return; lastCoinPush = key;
      const cfg = await ccfg(); if (!cfg.serverPush) return; const list = await D.find({ token: { $exists: true, $ne: "" }, cn: { $ne: false } }).project({ token: 1 }).toArray();
      if (h === 9) await push(list, { title: "⏳ Tangalaringiz 1 soatdan keyin yonadi!", body: "Soat 10:00 da yig'ilgan tangalar yo'qoladi. Hozir olib qo'ying 🪙", url: "animanxwa://coins" });
      else if (h >= cfg.pushFrom && h <= cfg.pushTo) await push(list, { title: "🪙 Yangi tanga tayyor!", body: "Tangani olib, yangi bob o'qing", url: "animanxwa://coins" });
    } catch (e) { console.error("tanga eslatmasi:", e.message); }
  }, 60000);
  app.listen(process.env.PORT || 3000, () => console.log("Server tayyor"));
}).catch(e => { console.error("MongoDB ga ulanib bo'lmadi:", e.message); process.exit(1); });
