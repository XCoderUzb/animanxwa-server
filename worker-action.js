// worker-action.js — GitHub Actions (7 GB RAM): pdftoppm + Multi-bob chidamlilik + S3/CDN + MongoDB + Full Info + Tugma
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const sharp = require("sharp");
const { MongoClient, ObjectId } = require("mongodb");
const { PDFDocument } = require("pdf-lib");

sharp.cache(false);
sharp.concurrency(2);

const BOT_TOKEN = process.env.BOT_TOKEN;
const MONGODB_URI = process.env.MONGODB_URI || process.env.MONGO_URI;
const DB_NAME = process.env.MONGO_DB_NAME || "";
const TASK_TYPE = (process.env.TASK_TYPE || "upload").toLowerCase();
const CHAT_ID = process.env.CHAT_ID;
const FILE_URL = process.env.FILE_URL;
const FILE_NAME = process.env.FILE_NAME || "chapter.pdf";
const MANGA_ID = process.env.MANGA_ID || "";
const CHAPTER_NUM_RAW = Number(process.env.CHAPTER_NUM || 0);
const VIP_FLAG = process.env.VIP_FLAG === "1";

const S3_BUCKET = process.env.S3_BUCKET || process.env.R2_BUCKET || "";
const S3_ENDPOINT = (process.env.S3_ENDPOINT || "").replace(/\/+$/, "");
const S3_KEY = process.env.S3_KEY || process.env.R2_ACCESS_KEY_ID || "";
const S3_SECRET = process.env.S3_SECRET || process.env.R2_SECRET_ACCESS_KEY || "";
const CDN_URL = (process.env.CDN_URL || process.env.R2_PUBLIC_URL || "").replace(/\/+$/, "");
const SITE_URL = (process.env.SITE_URL || "").replace(/\/+$/, "");

if (!BOT_TOKEN || !MONGODB_URI || !CHAT_ID || !FILE_URL) {
  console.error("Kerakli env o'zgaruvchilari yetishmayapti (BOT_TOKEN, MONGODB_URI, CHAT_ID, FILE_URL)!");
  process.exit(1);
}

const API = `https://api.telegram.org/bot${BOT_TOKEN}`;
const MAXW = Number(process.env.MAXW || 1600);
const CUT = Number(process.env.CUT || 1500);
const MAX_SLICE_H = Number(process.env.MAX_SLICE_H || 3200);
const WEBP_Q = Math.min(100, Math.max(75, Number(process.env.WEBP_Q || 88)));
const MAX_WEBP_BYTES = 1.8 * 1024 * 1024;

const BLOCKED_GEMINI_MODELS = new Set([
  "gemini-2.0-flash",
  "gemini-2.0-flash-lite",
  "gemini-2.0-flash-exp",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.5-pro",
  "gemini-4-argon"
]);

const GEMINI_FALLBACK_MODELS = [
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
  "gemini-4-hydrogen",
  "gemini-4-neon"
];

const TRANSLATOR_SYSTEM_PROMPT = `You are a professional Manhwa, Manhua & Manga translator and cleaner. Translate all visible text into natural, fluent Uzbek (Latin).
Return ONLY a valid JSON array:
[{"uzbek":"natural Uzbek text","box_2d":[ymin,xmin,ymax,xmax]}]
Coordinates ymin,xmin,ymax,xmax must be integers in range 0..1000. Keep SFX unchanged.`;

function detectChapterNum(fileName, fallback) {
  const m = String(fileName || "").match(/(\d+(?:\.\d+)?)\s*[-_]?\s*bob/i) || String(fileName || "").match(/chapter\s*[-_]?\s*(\d+(?:\.\d+)?)/i);
  if (m) return Number(m[1]);
  return fallback > 0 ? fallback : 0;
}

const CHAPTER_NUM = detectChapterNum(FILE_NAME, CHAPTER_NUM_RAW);

function fmtDur(sec) {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m}m ${r}s` : `${r}s`;
}

function fmtMb(bytes) {
  return `${(Number(bytes || 0) / 1048576).toFixed(2)} MB`;
}

function esc(s) {
  return String(s ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
}

function escapeXml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function tgCall(method, body) {
  const res = await fetch(`${API}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  return res.json().catch(() => ({}));
}

async function createProgress(text, replyMarkup = null) {
  const j = await tgCall("sendMessage", {
    chat_id: CHAT_ID,
    text,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    ...(replyMarkup ? { reply_markup: replyMarkup } : {})
  });
  return j?.result?.message_id || null;
}

async function updateProgress(messageId, text, replyMarkup = null) {
  if (!messageId) return createProgress(text, replyMarkup);
  await tgCall("editMessageText", {
    chat_id: CHAT_ID,
    message_id: messageId,
    text,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    ...(replyMarkup ? { reply_markup: replyMarkup } : {})
  });
  return messageId;
}

async function tgSay(text, replyMarkup = null) {
  try {
    await tgCall("sendMessage", {
      chat_id: CHAT_ID,
      text,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      ...(replyMarkup ? { reply_markup: replyMarkup } : {})
    });
  } catch (e) {
    console.error("tgSay:", e.message);
  }
}

// ---- S3 / Cloudflare R2 (AWS Signature V4) ----
function resolveS3Endpoint() {
  if (S3_ENDPOINT) {
    try {
      const u = new URL(S3_ENDPOINT);
      const pathname = u.pathname.replace(/\/+$/, "");
      const hasBucketInPath = pathname === `/${S3_BUCKET}` || pathname.startsWith(`/${S3_BUCKET}/`);
      return {
        host: u.host,
        basePath: hasBucketInPath ? pathname : `${pathname}/${S3_BUCKET}`.replace(/\/+/g, "/"),
        origin: `${u.protocol}//${u.host}`
      };
    } catch {
      // fallback pastda
    }
  }
  const acc = process.env.R2_ACCOUNT_ID || "";
  const host = `${acc}.r2.cloudflarestorage.com`;
  return { host, basePath: `/${S3_BUCKET}`, origin: `https://${host}` };
}

function hasS3() {
  return Boolean(S3_BUCKET && S3_KEY && S3_SECRET && (S3_ENDPOINT || process.env.R2_ACCOUNT_ID));
}

function hmac(key, data, enc) {
  return crypto.createHmac("sha256", key).update(data).digest(enc);
}

function sha256Hex(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

async function uploadToS3(key, buf, contentType = "image/webp") {
  const region = "auto";
  const service = "s3";
  const { host, basePath, origin } = resolveS3Endpoint();
  const encodedKey = key.split("/").map(encodeURIComponent).join("/");
  const canonicalUri = `${basePath}/${encodedKey}`.replace(/\/+/g, "/");
  const url = `${origin}${canonicalUri}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(buf);

  const canonicalHeaders =
    `content-type:${contentType}\n` +
    `host:${host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = "content-type;host;x-amz-content-sha256;x-amz-date";
  const canonicalRequest = `PUT\n${canonicalUri}\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${credentialScope}\n${sha256Hex(Buffer.from(canonicalRequest))}`;

  const kDate = hmac(`AWS4${S3_SECRET}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, "aws4_request");
  const signature = hmac(kSigning, stringToSign, "hex");

  const res = await fetch(url, {
    method: "PUT",
    headers: {
      "Content-Type": contentType,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      Authorization: `AWS4-HMAC-SHA256 Credential=${S3_KEY}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
    },
    body: buf
  });

  if (!res.ok) {
    const errTxt = await res.text().catch(() => "");
    throw new Error(`S3 PUT ${res.status}: ${errTxt.slice(0, 140)}`);
  }

  return CDN_URL ? `${CDN_URL}/${encodedKey}` : url;
}

// ---- Xavfsiz PDF -> PNG iterator (pdftoppm + pdf-to-img fallback) ----
function hasPdftoppm() {
  try {
    execFileSync("pdftoppm", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

async function* iterPdfPagesSafe(inPath, tmpDir, initialScale = 1.45) {
  const pagesDir = path.join(tmpDir, "pdf_pages");
  fs.mkdirSync(pagesDir, { recursive: true });

  if (hasPdftoppm()) {
    for (const sc of [initialScale, 1.0, 0.75]) {
      const prefix = path.join(pagesDir, `p_${sc}`);
      const dpi = Math.max(72, Math.round(104 * sc));
      try {
        execFileSync("pdftoppm", ["-png", "-r", String(dpi), inPath, prefix], {
          stdio: "pipe",
          maxBuffer: 50 * 1024 * 1024
        });
        const files = fs
          .readdirSync(pagesDir)
          .filter(f => f.startsWith(`p_${sc}-`) && f.endsWith(".png"))
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        if (files.length) {
          for (const f of files) {
            yield fs.readFileSync(path.join(pagesDir, f));
          }
          return;
        }
      } catch (e) {
        console.warn(`pdftoppm dpi=${dpi} xato:`, e.message);
      }
    }
  }

  const { pdf: pdfToImgFn } = await import("pdf-to-img");
  for (const sc of [initialScale, 1.0, 0.75]) {
    try {
      const doc = await pdfToImgFn(inPath, { scale: sc });
      for await (const pngBuf of doc) {
        yield pngBuf;
      }
      return;
    } catch (e) {
      console.warn(`pdf-to-img scale=${sc} xato:`, e.message);
    }
  }
}

// ---- Rasm kesish (WebP 16383px himoyasi bilan) ----
async function findSafeCutY(imgBuf, width, startY, endY) {
  const hb = Math.min(200, endY - startY - 400);
  if (hb <= 0) return endY;
  try {
    const { data, info } = await sharp(imgBuf, { limitInputPixels: false })
      .extract({ left: 0, top: endY - hb, width, height: hb })
      .flatten({ background: "#ffffff" })
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });

    for (let r = hb - 1; r >= 0; r--) {
      let lo = 255;
      let hi = 0;
      for (let x = 0; x < width; x += 8) {
        const v = data[(r * width + x) * info.channels];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (hi - lo < 8) return endY - hb + r + 1;
    }
  } catch {
    return endY;
  }
  return endY;
}

async function slicePngToWebp(pngBuf, isManga) {
  const meta = await sharp(pngBuf, { limitInputPixels: false }).metadata();
  const sw = meta.orientation >= 5 ? meta.height : meta.width;
  const sh = meta.orientation >= 5 ? meta.width : meta.height;
  if (!sw || !sh) throw new Error("Sahifa o'lchami aniqlanmadi");

  const tw = Math.min(sw, MAXW);
  const th = Math.max(1, Math.round((sh * tw) / sw));

  const resizedPng = await sharp(pngBuf, { limitInputPixels: false })
    .rotate()
    .resize({ width: tw, height: th, fit: "fill", kernel: "lanczos3" })
    .png()
    .toBuffer();

  const stepH = isManga ? Math.min(MAX_SLICE_H, 12000) : Math.min(MAX_SLICE_H, CUT * 2);
  const slices = [];
  let y = 0;

  while (y < th) {
    let e = Math.min(th, y + stepH);
    if (e < th) e = await findSafeCutY(resizedPng, tw, y, e);
    const h = Math.max(1, e - y);

    let outBuf = null;
    for (const q of [WEBP_Q, WEBP_Q - 6, WEBP_Q - 12, 70]) {
      const cand = await sharp(resizedPng, { limitInputPixels: false })
        .extract({ left: 0, top: y, width: tw, height: h })
        .webp({ quality: Math.max(50, q), effort: 4, smartSubsample: true })
        .toBuffer();
      outBuf = cand;
      if (cand.length <= MAX_WEBP_BYTES) break;
    }

    slices.push({ buf: outBuf, w: tw, h, size: outBuf.length });
    y = e;
  }

  return slices;
}

function getDb(client) {
  return DB_NAME ? client.db(DB_NAME) : client.db();
}

async function findMangaByAnyId(M, idRaw) {
  if (!idRaw) return null;
  let m = await M.findOne({ _id: idRaw }).catch(() => null);
  if (!m && /^\d+$/.test(idRaw)) m = await M.findOne({ _id: Number(idRaw) }).catch(() => null);
  if (!m && ObjectId.isValid(idRaw)) m = await M.findOne({ _id: new ObjectId(idRaw) }).catch(() => null);
  if (!m && /^\d+$/.test(idRaw)) m = await M.findOne({ id: Number(idRaw) }).catch(() => null);
  if (!m) m = await M.findOne({ id: idRaw }).catch(() => null);
  return m;
}

// ---- MUKAMMAL YUKLASH (UPLOAD) ----
async function runUpload(client) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gh-up-"));
  const inPath = path.join(tmpDir, "source.bin");
  const tStart = Date.now();
  let msgId = null;

  try {
    const s3Enabled = hasS3();
    msgId = await createProgress(
      `📦 <b>Bob yuklash boshlandi</b> (7 GB RAM)\n` +
        `• Fayl: <b>${esc(FILE_NAME)}</b>\n` +
        `• Bob: <b>${CHAPTER_NUM || "?"}</b> · VIP: <b>${VIP_FLAG ? "Ha" : "Yo'q"}</b>\n` +
        `• S3/CDN: <b>${s3Enabled ? "Ulangan ✅" : "Yo'q (faqat kesish)"}</b>\n` +
        `• Holat: 0% tayyor`
    );

    const tDl = Date.now();
    const dlRes = await fetch(FILE_URL);
    if (!dlRes.ok) throw new Error(`Faylni yuklab bo'lmadi: HTTP ${dlRes.status}`);
    const srcBuf = Buffer.from(await dlRes.arrayBuffer());
    fs.writeFileSync(inPath, srcBuf);
    const dlSec = (Date.now() - tDl) / 1000;
    const srcSize = srcBuf.length;

    const db = getDb(client);
    const M = db.collection("mangas");
    const P = db.collection("pages");
    const manga = await findMangaByAnyId(M, MANGA_ID);
    const isManga = manga && String(manga.type).toLowerCase() === "manga";

    const tCut = Date.now();
    const isPdf = srcBuf.subarray(0, 5).toString("latin1") === "%PDF-";
    const sources = isPdf ? iterPdfPagesSafe(inPath, tmpDir, 1.45) : [srcBuf];

    let pageCount = 0;
    let skippedPages = 0;
    let totalSlicesBytes = 0;
    const pagesMeta = [];
    let lastEdit = 0;

    for await (const pngBuf of sources) {
      pageCount++;
      try {
        const slices = await slicePngToWebp(pngBuf, isManga);
        for (const sl of slices) {
          const idx = pagesMeta.length;
          const key = `p/${Date.now().toString(36)}-${crypto.randomBytes(5).toString("hex")}-${idx}.webp`;
          const localFile = path.join(tmpDir, `${idx}.webp`);
          fs.writeFileSync(localFile, sl.buf);
          totalSlicesBytes += sl.size;
          pagesMeta.push({ key, u: "", w: sl.w, h: sl.h, size: sl.size, localFile });
        }
      } catch (pageErr) {
        skippedPages++;
        console.error(`Sahifa ${pageCount} o'tkazib yuborildi (${FILE_NAME}):`, pageErr.message);
        continue;
      }

      if (Date.now() - lastEdit > 2500) {
        lastEdit = Date.now();
        const elapsed = (Date.now() - tStart) / 1000;
        msgId = await updateProgress(
          msgId,
          `📦 <b>Bob kesilmoqda</b> (${esc(FILE_NAME)})\n` +
            `• Sahifalar: <b>${pageCount}</b> (o'tkazildi: <b>${skippedPages}</b>)\n` +
            `• Bo'laklar: <b>${pagesMeta.length}</b> (${fmtMb(totalSlicesBytes)})\n` +
            `• O'tdi: <code>${fmtDur(elapsed)}</code>`
        );
      }
    }

    if (!pagesMeta.length) {
      throw new Error(`Birorta ham sahifa kesilmadi (skipped=${skippedPages})`);
    }
    const cutSec = (Date.now() - tCut) / 1000;

    const tS3 = Date.now();
    let s3Uploaded = 0;
    let s3Err = "";

    if (s3Enabled && pagesMeta.length) {
      let cursor = 0;
      const concurrency = 4;
      const s3Worker = async () => {
        while (cursor < pagesMeta.length) {
          const i = cursor++;
          const item = pagesMeta[i];
          const buf = fs.readFileSync(item.localFile);
          let url = "";
          let lastE = null;
          for (let attempt = 1; attempt <= 3; attempt++) {
            try {
              url = await uploadToS3(item.key, buf, "image/webp");
              break;
            } catch (e) {
              lastE = e;
              await new Promise(r => setTimeout(r, 400 * attempt));
            }
          }
          if (url) {
            item.u = url;
            s3Uploaded++;
          } else {
            s3Err = lastE ? lastE.message : "S3 xato";
            throw lastE;
          }
          if (i % 5 === 0 || i === pagesMeta.length - 1) {
            const pct = 80 + Math.round((s3Uploaded / pagesMeta.length) * 18);
            msgId = await updateProgress(
              msgId,
              `☁️ <b>S3/CDN ga yuklanmoqda</b> (${esc(FILE_NAME)})\n` +
                `• Bo'laklar: <b>${s3Uploaded}/${pagesMeta.length}</b>\n` +
                `• Holat: <b>${pct}% tayyor</b>`
            );
          }
        }
      };
      await Promise.all(Array.from({ length: concurrency }, s3Worker));
    }
    const s3Sec = (Date.now() - tS3) / 1000;

    let dbSaved = false;
    let chapterId = null;
    if (manga && CHAPTER_NUM > 0 && s3Enabled && s3Uploaded === pagesMeta.length && pagesMeta.length > 0) {
      const exists = (manga.chapters || []).some(c => Number(c.num) === CHAPTER_NUM);
      if (!exists) {
        chapterId = Date.now();
        await P.insertOne({
          _id: chapterId,
          mid: manga._id,
          pages: pagesMeta.map(x => ({ u: x.u, w: x.w, h: x.h }))
        });
        await M.updateOne(
          { _id: manga._id },
          {
            $push: {
              chapters: {
                id: chapterId,
                num: CHAPTER_NUM,
                vol: 0,
                season: 0,
                title: "",
                vip: VIP_FLAG ? 1 : 0,
                at: chapterId
              }
            }
          }
        );
        dbSaved = true;
      }
    }

    await db.collection("worker_uploads").insertOne({
      chatId: String(CHAT_ID),
      mangaId: manga ? manga._id : MANGA_ID,
      chapterNum: CHAPTER_NUM,
      vip: VIP_FLAG ? 1 : 0,
      fileName: FILE_NAME,
      pages: pageCount,
      skippedPages,
      slices: pagesMeta.length,
      s3Uploaded,
      dbSaved,
      chapterId,
      totalBytes: totalSlicesBytes,
      urls: pagesMeta.map(x => ({ u: x.u, w: x.w, h: x.h })),
      status: dbSaved ? "published_to_s3_and_db" : s3Uploaded === pagesMeta.length ? "uploaded_to_s3" : "sliced_only",
      at: Date.now()
    });

    const totalSec = (Date.now() - tStart) / 1000;
    const avgSpeed = totalSec > 0 ? (pageCount / (totalSec / 60)).toFixed(1) : "0";
    const okPages = Math.max(0, pageCount - skippedPages);
    const pctDone = pageCount > 0 ? Math.round((okPages / pageCount) * 100) : 100;
    const statusLabel = dbSaved
      ? "✅ Saytga saqlandi (S3 + MongoDB)"
      : s3Uploaded === pagesMeta.length && s3Enabled
        ? "☁️ S3/CDN ga yuklandi"
        : "📦 Faqat kesildi (S3 env sozlanmagan)";

    const buttons = [];
    if (SITE_URL) {
      buttons.push([{ text: "🌐 Saytni ochish", url: SITE_URL }]);
    } else if (pagesMeta[0]?.u) {
      buttons.push([{ text: "🖼 1-sahifani ko'rish", url: pagesMeta[0].u }]);
    }

    const fullInfo =
      `✅ <b>FULL INFO — ${CHAPTER_NUM || "?"}-bob yuklandi (${pctDone}% tayyor)</b>\n` +
      `• Manga: <b>${esc(manga ? manga.title : MANGA_ID || "Noma'lum")}</b>\n` +
      `• Fayl: <b>${esc(FILE_NAME)}</b> (${fmtMb(srcSize)})\n` +
      `• Sahifalar: <b>${okPages}/${pageCount}</b>${skippedPages ? ` (o'tkazildi: ${skippedPages})` : ""} (<b>${pctDone}% tayyor</b>)\n` +
      `• Bo'laklar: <b>${pagesMeta.length} ta WebP</b> (${fmtMb(totalSlicesBytes)})\n` +
      `• S3 yuklash: <b>${s3Uploaded}/${pagesMeta.length}</b>${s3Err ? ` (⚠️ ${esc(s3Err)})` : ""}\n` +
      `• Holat: <b>${statusLabel}</b>${chapterId ? ` · ID: <code>${chapterId}</code>` : ""}\n` +
      `• Jami vaqt: <code>${fmtDur(totalSec)}</code> (~${avgSpeed} sahifa/daq)\n` +
      `• Bosqichlar: Yuklash <code>${fmtDur(dlSec)}</code> · Kesish <code>${fmtDur(cutSec)}</code> · S3 <code>${fmtDur(s3Sec)}</code>`;

    const markup = buttons.length ? { inline_keyboard: buttons } : null;
    msgId = await updateProgress(msgId, fullInfo, markup);
  } catch (err) {
    await tgSay(`❌ <b>Upload worker xatosi</b> (${esc(FILE_NAME)}): <code>${esc(err.message)}</code>`);
    process.exitCode = 1;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// ---- TARJIMA (TRANSLATE) ----
function normalizeBlocks(raw) {
  const cleaned = String(raw || "").replace(/```json/gi, "").replace(/```/g, "").trim();
  const s = cleaned.indexOf("[");
  const e = cleaned.lastIndexOf("]");
  let arr = [];
  if (s !== -1 && e !== -1) {
    try {
      const parsed = JSON.parse(cleaned.slice(s, e + 1));
      if (Array.isArray(parsed)) arr = parsed;
    } catch {
      arr = [];
    }
  }
  return arr
    .map(item => {
      if (!item || typeof item !== "object") return null;
      const uzbek = String(item.uzbek || item.text || "").trim();
      const box = Array.isArray(item.box_2d) && item.box_2d.length === 4 ? item.box_2d : null;
      if (!uzbek || !box) return null;
      return { uzbek, box_2d: box.map(n => Math.max(0, Math.min(1000, Number(n) || 0))) };
    })
    .filter(Boolean);
}

function wrapText(text, maxCharsPerLine) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = "";
  for (const w of words) {
    const token = w.length > 18 && /^(.)\1{8,}$/i.test(w) ? w.slice(0, 8) + "..." : w;
    const next = cur ? `${cur} ${token}` : token;
    if (next.length <= maxCharsPerLine) cur = next;
    else {
      if (cur) lines.push(cur);
      cur = token.length > maxCharsPerLine ? token.slice(0, maxCharsPerLine) : token;
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 5);
}

async function resolveActiveApi(client) {
  const db = getDb(client);
  const apiCol = db.collection("tarjima_apilar");
  const settingsCol = db.collection("tarjima_sozlamalari");
  const apis = await apiCol.find({}).sort({ createdAt: 1 }).toArray();
  if (!apis.length) return null;
  const settings = (await settingsCol.findOne({ _id: "main" })) || {};
  const activeApi = apis.find(a => String(a._id) === String(settings.activeApiId)) || apis[0];
  return { db, activeApi, settings };
}

async function translatePageWithProvider(api, jpegBuf) {
  const provider = String(api.provider || "gemini").toLowerCase();
  const base64 = jpegBuf.toString("base64");
  if (provider !== "gemini") throw new Error(`Hozircha faqat gemini translate yoqilgan (${provider})`);

  const rawModel = String(api.model || "").replace(/^models\//i, "").trim();
  const models = [
    rawModel && !BLOCKED_GEMINI_MODELS.has(rawModel) ? rawModel : "",
    ...GEMINI_FALLBACK_MODELS
  ].filter((v, i, a) => v && a.indexOf(v) === i);

  const baseEndpoint = (api.endpoint || "https://generativelanguage.googleapis.com").replace(/\/+$/, "");
  let lastErr = null;

  for (const model of models) {
    const url = `${baseEndpoint}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(api.key)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: TRANSLATOR_SYSTEM_PROMPT }] },
        contents: [
          {
            role: "user",
            parts: [
              { text: "Translate visible text and return JSON array." },
              { inlineData: { mimeType: "image/jpeg", data: base64 } }
            ]
          }
        ],
        generationConfig: { temperature: 0.2, responseMimeType: "application/json" }
      })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      const txt = data.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "[]";
      return { blocks: normalizeBlocks(txt), usedModel: model };
    }
    lastErr = new Error(`${model}: ${data.error?.message || res.status}`);
  }
  throw lastErr || new Error("Gemini xatosi");
}

async function renderTranslatedPage(jpegBuf, result) {
  const blocks = result?.blocks || [];
  if (!blocks.length) return jpegBuf;
  const meta = await sharp(jpegBuf, { limitInputPixels: false }).metadata();
  const w = meta.width || 1000;
  const h = meta.height || 1400;
  const items = [];

  blocks.forEach((b, idx) => {
    const [ymin, xmin, ymax, xmax] = b.box_2d;
    const bx = (xmin / 1000) * w;
    const by = (ymin / 1000) * h;
    const bw = Math.min(w - bx - 8, ((xmax - xmin) / 1000) * w);
    const bh = Math.min(h - by - 8, ((ymax - ymin) / 1000) * h);
    if (bw < 50 || bh < 28 || (bw * bh) / (w * h) > 0.35) return;

    const fsPx = Math.max(12, Math.min(22, Math.round(Math.min(bw / 9, bh / 3.2))));
    const lines = wrapText(b.uzbek, Math.max(6, Math.floor((bw - 16) / (fsPx * 0.58))));
    if (!lines.length) return;
    const lineH = Math.round(fsPx * 1.25);
    const rectH = Math.max(bh, lines.length * lineH + 10);
    const rectY = Math.max(4, Math.min(h - rectH - 4, by + (bh - rectH) / 2));
    const rectX = Math.max(4, Math.min(w - bw - 4, bx));

    const tspans = lines
      .map((l, i) => `<tspan x="${rectX + bw / 2}" y="${rectY + 12 + i * lineH + fsPx * 0.8}">${escapeXml(l)}</tspan>`)
      .join("");
    items.push(
      `<clipPath id="c${idx}"><rect x="${rectX}" y="${rectY}" width="${bw}" height="${rectH}" rx="10"/></clipPath>` +
      `<g clip-path="url(#c${idx})">` +
      `<rect x="${rectX}" y="${rectY}" width="${bw}" height="${rectH}" rx="10" fill="rgba(255,255,255,0.94)" stroke="#111827" stroke-width="1.2"/>` +
      `<text text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-weight="700" font-size="${fsPx}" fill="#000">${tspans}</text>` +
      `</g>`
    );
  });

  if (!items.length) return jpegBuf;
  const svg = Buffer.from(`<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">${items.join("")}</svg>`);
  return sharp(jpegBuf, { limitInputPixels: false }).composite([{ input: svg, top: 0, left: 0 }]).jpeg({ quality: 88 }).toBuffer();
}

async function runTranslate(client) {
  const resolved = await resolveActiveApi(client);
  if (!resolved) return tgSay("⚠️ Faol tarjima API topilmadi.");
  const { activeApi } = resolved;
  const baseName = FILE_NAME.replace(/\.pdf$/i, "").trim();
  const outFileName = `Tr ${baseName}.pdf`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gh-tr-"));
  const tStart = Date.now();
  let msgId = await createProgress(`🚀 <b>Tarjima boshlandi</b>: <b>${esc(baseName)}</b> · 0%`);

  try {
    const dlRes = await fetch(FILE_URL);
    if (!dlRes.ok) throw new Error(`Yuklab bo'lmadi: HTTP ${dlRes.status}`);
    const inPdfPath = path.join(tmpDir, "input.pdf");
    fs.writeFileSync(inPdfPath, Buffer.from(await dlRes.arrayBuffer()));

    const outDoc = await PDFDocument.create();
    let pageIdx = 0, translatedPages = 0, usedModel = activeApi.model || "auto", lastEdit = 0;

    for await (const pngBuf of iterPdfPagesSafe(inPdfPath, tmpDir, 1.4)) {
      pageIdx++;
      const jpegBuf = await sharp(pngBuf, { limitInputPixels: false }).resize({ width: 1200, withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
      let res = { blocks: [] };
      try {
        res = await translatePageWithProvider(activeApi, jpegBuf);
        if (res.usedModel) usedModel = res.usedModel;
        if (res.blocks.length) translatedPages++;
      } catch (e) {
        console.error(`Sahifa ${pageIdx}:`, e.message);
      }
      const outPageBuf = await renderTranslatedPage(jpegBuf, res);
      const jpg = await outDoc.embedJpg(outPageBuf);
      const p = outDoc.addPage([jpg.width, jpg.height]);
      p.drawImage(jpg, { x: 0, y: 0, width: jpg.width, height: jpg.height });

      if (Date.now() - lastEdit > 2500) {
        lastEdit = Date.now();
        const elapsed = (Date.now() - tStart) / 1000;
        msgId = await updateProgress(
          msgId,
          `⚙️ <b>Tarjima</b> (${esc(baseName)})\n• Sahifalar: <b>${pageIdx}</b> (${translatedPages} tarjima)\n• O'tdi: <code>${fmtDur(elapsed)}</code>`
        );
      }
    }

    const outPdfPath = path.join(tmpDir, outFileName);
    fs.writeFileSync(outPdfPath, Buffer.from(await outDoc.save()));
    const form = new FormData();
    form.append("chat_id", String(CHAT_ID));
    form.append("caption", `Tayor\n${outFileName}`);
    form.append("document", new Blob([fs.readFileSync(outPdfPath)], { type: "application/pdf" }), outFileName);
    await fetch(`${API}/sendDocument`, { method: "POST", body: form });

    const pctDone = pageIdx ? Math.round((translatedPages / pageIdx) * 100) : 0;
    await tgSay(`✅ <b>Full Info — ${esc(baseName)}</b>\n• Tarjima: <b>${translatedPages}/${pageIdx}</b> (<b>${pctDone}% tayyor</b>)\n• Model: <code>${esc(usedModel)}</code> · Vaqt: <code>${fmtDur((Date.now() - tStart) / 1000)}</code>`);
  } catch (err) {
    await tgSay(`❌ Tarjima xatosi: <code>${esc(err.message)}</code>`);
    process.exitCode = 1;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

(async () => {
  const client = new MongoClient(MONGODB_URI);
  await client.connect();
  try {
    if (TASK_TYPE === "translate") await runTranslate(client);
    else await runUpload(client);
  } finally {
    await client.close();
  }
})();
