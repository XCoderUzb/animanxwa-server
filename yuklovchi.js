// Yuklovchi bot: bot.js ni RAM ko'p mashinada (kompyuter yoki VPS) ishlatadi. Render'ga tegmaydi.
// DIQQAT: avval Render'dan BOT_TOKEN ni o'chiring, keyin shu tokenni bu yerdagi .env ga yozing.
// Ishga tushirish: node --env-file=.env yuklovchi.js
const crypto = require("crypto"), { MongoClient } = require("mongodb");
const { MONGODB_URI, BOT_TOKEN } = process.env;
if (!MONGODB_URI || !BOT_TOKEN) { console.error("MONGODB_URI va BOT_TOKEN kerak"); process.exit(1); }
delete process.env.PUBLIC_URL; delete process.env.RENDER_EXTERNAL_URL;

// --- quyidagi qismlar server.js dan o'zgarishsiz olingan (R2 ombori va bildirishnoma) ---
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
let N, D;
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
const pushSaved = async (mid, msg) => push(await D.find({ saved: mid, token: { $exists: true, $ne: "" } }).project({ token: 1 }).toArray(), msg);
const notifyChapter = (mg, ch) => {
  N.insertOne({ at: Date.now(), kind: "chap", to: "saved", mid: mg._id, title: mg.title, type: mg.type, num: ch.num }).catch(e => console.error("notif:", e.message));
  pushSaved(mg._id, { title: mg.title, body: `${mg.type}ni yangi bobi chiqdi · ${ch.num}-bob chiqdi ✓`, image: /^https?:/.test(mg.cover || "") ? mg.cover : "", url: `animanxwa://${mg.type.toLowerCase()}/${slug(mg.title) || mg._id}/${ch.num}` }).catch(e => console.error("push:", e.message));
};

// --- Telegramdan xabarlarni o'zimiz so'rab olamiz (domen va HTTPS kerak emas) ---
const API = "https://api.telegram.org/bot" + BOT_TOKEN;
const api = async (m, b) => { const j = await (await fetch(API + "/" + m, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b || {}), signal: AbortSignal.timeout(60000) })).json(); if (!j.ok) throw Error(j.description); return j.result; };

(async () => {
  await api("deleteWebhook"); // bitta bot: xabarlar endi shu serverga keladi (avval Render'dan BOT_TOKEN ni o'chiring)
  const db = (await MongoClient.connect(MONGODB_URI)).db("animanxwa"), col = n => db.collection(n);
  const M = col("manga"), P = col("pages"), C = col("cfg"), G = col("acc"); N = col("notif"); D = col("dev");
  const bz = async () => ((await C.findOne({ _id: "baza" })) || { list: [] }).list;
  let hook; const app = { post: (path, fn) => { hook = fn; } };
  let bt = null; const nc = (mg, ch) => { notifyChapter(mg, ch); if (bt && bt.onChapter) bt.onChapter(mg, ch); }; // kanalga post uchun ham xabar beriladi
  bt = require("./bot")({ app, M, P, bz, notifyChapter: nc, D, C, G, db, store });
  if (!hook) throw Error("bot.js ishga tushmadi");
  const secret = crypto.createHash("sha256").update("tg" + BOT_TOKEN).digest("hex").slice(0, 32);
  console.log("Yuklovchi bot tayyor (RENDER_EXTERNAL_URL haqidagi xabar bu yerda normal)");
  for (let offset = 0; ;) {
    try {
      for (const u of await api("getUpdates", { offset, timeout: 30, allowed_updates: ["message", "callback_query"] })) {
        offset = u.update_id + 1;
        hook({ headers: { "x-telegram-bot-api-secret-token": secret }, body: u }, { sendStatus() {} });
      }
    } catch (e) { console.error("getUpdates:", e.message, /webhook/i.test(e.message) ? "- Render'da BOT_TOKEN hali turibdi" : ""); await new Promise(r => setTimeout(r, 5000)); }
  }
})().catch(e => { console.error(e.message); process.exit(1); });
