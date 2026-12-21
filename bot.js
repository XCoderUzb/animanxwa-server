// Telegram bot: Smart Hybrid (PC Worker / GitHub Actions 7GB RAM / Render)
// Limit: 2 GB gacha | Faqat R2 | PDF yuklash 100% GitHub Actions
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const sharp = require("sharp");
const { Readable } = require("stream");
const { pipeline } = require("stream/promises");
const { TelegramClient } = require("telegram");
const { StringSession } = require("telegram/sessions");

sharp.cache(false);
sharp.concurrency(1);

const GH_REPO_OWNER = "XCoderUzb";
const GH_REPO_NAME = "animanxwa-server";
const GH_WORKFLOW_FILE = "heavy-worker.yml";

module.exports = function ({ app, M, P, bz, notifyChapter, D, C, db, store }) {
  const TOKEN = process.env.BOT_TOKEN;
  if (!TOKEN) return console.log("BOT_TOKEN yo'q: Telegram bot o'chirilgan");
  const ADMINS = new Set([...(process.env.TG_ADMINS || "").split(","), "7797502113"].map(s => s.trim()).filter(Boolean));
  const SITE = (process.env.SITE_URL || "").replace(/\/+$/, "");
  const SECRET = crypto.createHash("sha256").update("tg" + TOKEN).digest("hex").slice(0, 32);
  const HAS_MT = Boolean(process.env.TG_API_ID && process.env.TG_API_HASH);
  const API = "https://api.telegram.org/bot" + TOKEN;
  const MAXW = +process.env.MAXW || 1600;
  const WQ = Math.min(100, Math.max(80, +process.env.WEBP_Q || 93));
  const MAXB = 1.6e6;
  const PDFPX = +process.env.PDF_MAXPX || 16e6;
  const CUT = 1500;
  const LIMIT = 2 * 1024 * 1024 * 1024;
  const SS = new Map();
  const WU = db && db.collection("worker_uploads");

  let pcSeen = 0;
  const pcOnline = () => Date.now() - pcSeen < 40000;
  const pcJobs = new Map();

  const tg = async (m, b) => {
    const r = await fetch(API + "/" + m, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(b || {})
    });
    const j = await r.json().catch(() => ({}));
    if (!j.ok) throw Error(j.description || "Telegram xatosi");
    return j.result;
  };
  const say = (id, text, kb) => tg("sendMessage", {
    chat_id: id,
    text,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    ...(kb ? { reply_markup: { inline_keyboard: kb } } : {})
  }).catch(e => console.error("sendMessage:", e.message));
  const edit = (id, mid, text) => tg("editMessageText", {
    chat_id: id,
    message_id: mid,
    text,
    parse_mode: "HTML"
  }).catch(() => {});
  const esc = s => String(s).replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  const slug = t => String(t).toLowerCase().replace(/[ʻ'’‘`]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const SAVEKB = [[{ text: "Saqlash ✓", callback_data: "save" }, { text: "Bekor ✕", callback_data: "cancel" }]];
  const DRAFTKB = [[{ text: "Draftlarni tekshirish / Saqlash ✓", callback_data: "check_drafts" }, { text: "Bekor ✕", callback_data: "cancel" }]];

  const fresh = () => ({ step: "link", files: [], errs: [], q: Promise.resolve(), pending: 0, busy: false, dir: null, mg: null, num: null, t: null });
  const sess = id => { let s = SS.get(id); if (!s) SS.set(id, s = fresh()); return s; };
  const wipe = s => { clearTimeout(s.t); if (s.dir) fs.rm(s.dir, { recursive: true, force: true }, () => {}); };
  const reset = id => {
    const s = SS.get(id);
    if (s) wipe(s);
    SS.delete(id);
    for (const [jid, j] of pcJobs) {
      if (j.s === s) { clearInterval(j.iv); pcJobs.delete(jid); }
    }
  };

  const mb = () => Math.round(process.memoryUsage().rss / 1048576);
  const freeMem = () => { if (global.gc) { try { global.gc(); } catch (e) {} } };
  const note = (f, text, force) => {
    if (!f.pm) return;
    const t = Date.now();
    if (!force && t - (f.lt || 0) < 2200) return;
    f.lt = t;
    edit(f.chat, f.pm, text + `\n<i>${pcOnline() ? "💻 PC Worker" : "☁️ Render RAM " + mb() + " MB"}</i>`);
  };
  const tell = t => ADMINS.forEach(a => say(a, t));
  process.on("unhandledRejection", e => { console.error("unhandledRejection:", e); tell("⚠️ Server xatosi: " + esc(e && e.message || e)); });
  process.on("uncaughtException", e => { console.error("uncaughtException:", e); tell("⚠️ Server xatosi: " + esc(e && e.message || e)); });

  async function dlToFile(f, dest) {
    if (f.size && f.size <= 20 * 1024 * 1024) {
      try {
        const info = await tg("getFile", { file_id: f.fid });
        const r = await fetch("https://api.telegram.org/file/bot" + TOKEN + "/" + info.file_path);
        if (r.ok) return pipeline(Readable.fromWeb(r.body), fs.createWriteStream(dest));
      } catch (_) {}
    }
    if (!HAS_MT) {
      const info = await tg("getFile", { file_id: f.fid });
      const r = await fetch("https://api.telegram.org/file/bot" + TOKEN + "/" + info.file_path);
      if (!r.ok) throw Error("faylni yuklab bo'lmadi");
      return pipeline(Readable.fromWeb(r.body), fs.createWriteStream(dest));
    }
    const apiId = +process.env.TG_API_ID;
    const apiHash = process.env.TG_API_HASH;
    const c = new TelegramClient(new StringSession(""), apiId, apiHash, { connectionRetries: 3 });
    const ws = fs.createWriteStream(dest);
    let last = 0;
    try {
      await c.start({ botAuthToken: TOKEN });
      const msgs = await c.getMessages(f.chat, { ids: [f.mid] });
      const msg = msgs && msgs[0];
      if (!msg || !msg.media) throw Error("Katta fayl topilmadi (xabarni qayta yuboring)");
      for await (const chunk of c.iterDownload({ file: msg.media, requestSize: 512 * 1024 })) {
        if (!ws.write(chunk)) await new Promise(res => ws.once("drain", res));
        if (Date.now() - last > 3000) {
          last = Date.now();
          note(f, `⬇️ «${esc(f.name)}»: yuklanmoqda ${(ws.bytesWritten / 1048576).toFixed(1)} MB`);
        }
      }
    } finally {
      await new Promise(res => ws.end(res));
      try { await c.disconnect(); } catch (e) {}
      try { await c.destroy(); } catch (e) {}
      freeMem();
    }
  }

  async function dispatchUploadToGitHub(s, f) {
    const ghToken = process.env.GH_TOKEN;
    if (!ghToken) throw new Error("GH_TOKEN yo'q");
    if (!f.fid) throw new Error("file_id yo'q");

    const info = await tg("getFile", { file_id: f.fid });
    if (!info || !info.file_path) throw new Error("getFile file_path qaytarmadi");
    const fileUrl = `https://api.telegram.org/file/bot${TOKEN}/${info.file_path}`;

    const res = await fetch(
      `https://api.github.com/repos/${GH_REPO_OWNER}/${GH_REPO_NAME}/actions/workflows/${GH_WORKFLOW_FILE}/dispatches`,
      {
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
            task_type: "upload",
            chat_id: String(f.chat),
            file_url: fileUrl,
            file_name: f.name || "chapter.pdf",
            manga_id: String((s.mg && s.mg._id) || ""),
            chapter_num: String(s.num || 0),
            vip_flag: s.vip ? "1" : "0"
          }
        })
      }
    );

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`GH ${res.status}: ${body.slice(0, 200)}`);
    }
    return true;
  }

  async function pullWorkerDrafts(id, s) {
    if (!WU || !s.mg) return [];
    const docs = await WU.find({
      chatId: String(id),
      mangaId: s.mg._id,
      status: { $in: ["draft_ready", "uploaded_to_s3"] },
      consumed: { $ne: true }
    }).sort({ at: 1 }).toArray();

    if (!docs.length) return [];

    if (!s.multi) {
      const newItems = docs.flatMap(d => (d.items || d.urls || []).filter(x => x && x.u));
      if (!newItems.length) return [];
      const existing = s.files.find(f => f.mergedDraft);
      if (existing) {
        existing.out.push(...newItems.map(x => ({ u: x.u, w: x.w || 1200, h: x.h || 1600, size: x.size || 0 })));
        existing.name += " + " + docs.map(d => d.fileName).join(" + ");
      } else {
        s.files = s.files.filter(f => !f.ghDispatched);
        s.files.push({
          mid: docs[0].at || Date.now(),
          name: docs.map(d => d.fileName).join(" + "),
          mergedDraft: true,
          out: newItems.map(x => ({ u: x.u, w: x.w || 1200, h: x.h || 1600, size: x.size || 0 }))
        });
      }
    } else {
      s.files = s.files.filter(f => !f.ghDispatched);
      docs.forEach((d, i) => {
        const items = (d.items || d.urls || []).filter(x => x && x.u);
        if (!items.length) return;
        s.files.push({
          mid: d.at || Date.now() + i,
          name: d.fileName || `bob_${i + 1}.pdf`,
          out: items.map(x => ({ u: x.u, w: x.w || 1200, h: x.h || 1600, size: x.size || 0 }))
        });
      });
    }

    await WU.updateMany(
      { _id: { $in: docs.map(d => d._id) } },
      { $set: { consumed: true, consumedAt: Date.now() } }
    );
    return docs;
  }

  const translator = require("./translator")({ tg, say, edit, db, ADMINS, dlToFile });

  async function findManga(text) {
    let type, s;
    const m = text.match(/(manga|manhwa|manhua|novella)\/([^\/\s?#]+)/i);
    if (m) { type = m[1].toLowerCase(); s = m[2]; }
    else {
      const a = text.match(/[?&]t=(manga|manhwa|manhua|novella)/i);
      const b = text.match(/[?&]s=([^&\s#]+)/);
      if (a && b) { type = a[1].toLowerCase(); s = b[1]; }
    }
    if (!s) return null;
    try { s = decodeURIComponent(s).toLowerCase(); } catch (e) { s = s.toLowerCase(); }
    const all = await M.find({}).toArray();
    return all.find(x => x.type.toLowerCase() == type && slug(x.title) == s) || all.find(x => slug(x.title) == s) || all.find(x => String(x._id) == s) || null;
  }
  const info = mg => {
    const ns = (mg.chapters || []).map(c => c.num).sort((a, b) => a - b);
    const next = ns.length ? Math.floor(ns[ns.length - 1]) + 1 : 1;
    return {
      next,
      text: `${esc(mg.type)} topildi: <b>${esc(mg.title)}</b> ✓\nMavjud boblar: ${ns.length ? ns.join(", ") : "yo'q"}\n\nYangi bob raqamini kiriting (masalan: ${next}):`
    };
  };

  async function cutAt(base, tw, y, e) {
    const hb = Math.min(240, e - y - 500);
    if (hb <= 0) return e;
    const { data, info: n } = await base().extract({ left: 0, top: e - hb, width: tw, height: hb }).flatten({ background: "#ffffff" }).greyscale().raw().toBuffer({ resolveWithObject: true });
    for (let r = hb - 1; r >= 0; r--) {
      let lo = 255, hi = 0;
      for (let i = 0; i < tw; i += 6) {
        const v = data[(r * tw + i) * n.channels];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (hi - lo < 6) return e - hb + r + 1;
    }
    return e;
  }
  async function slices(src, cut) {
    const meta = await sharp(src, { failOn: "none" }).metadata();
    const sw = meta.orientation >= 5 ? meta.height : meta.width;
    const sh = meta.orientation >= 5 ? meta.width : meta.height;
    if (!sw || !sh) throw Error("rasm emas");
    const tw = Math.min(sw, MAXW);
    const th = Math.round(sh * tw / sw);
    const base = () => {
      const x = sharp(src, { failOn: "none" }).rotate();
      return tw < sw ? x.resize({ width: tw, height: th, fit: "fill", kernel: "lanczos3" }) : x;
    };
    const out = [];
    let y = 0;
    while (y < th) {
      let e = Math.min(th, y + (cut ? CUT : 15000));
      if (e < th) e = await cutAt(base, tw, y, e);
      const h = e - y;
      let b;
      for (const q of [WQ, WQ - 5, WQ - 10, WQ - 18]) {
        b = await base().extract({ left: 0, top: y, width: tw, height: h }).webp({ quality: q, effort: 4, smartSubsample: true }).toBuffer();
        if (b.length < MAXB) break;
      }
      out.push({ buf: b, w: tw, h });
      y = e;
    }
    return out;
  }

  const DRIVE = /drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?[^\s]*?id=)([\w-]{20,})/gi;
  async function driveGet(did, dest, f) {
    let url = `https://drive.usercontent.google.com/download?id=${did}&export=download&confirm=t`;
    const iv = setInterval(() => {
      try { note(f, `⬇️ «${esc(f.name)}»: Drive'dan yuklanmoqda: ${(fs.statSync(dest).size / 1048576).toFixed(1)} MB`); } catch (e) {}
    }, 3000);
    try {
      for (let t = 0; t < 3; t++) {
        const r = await fetch(url, { redirect: "follow" });
        if (!r.ok) throw Error("Drive xatosi " + r.status);
        if (!/text\/html/i.test(r.headers.get("content-type") || "")) {
          return await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(dest));
        }
        const h = await r.text();
        const q = [...h.matchAll(/name="(id|export|confirm|uuid|authuser)" value="([^"]*)"/g)];
        if (!q.length) throw Error("Drive fayl ochiq emas yoki limit tugagan: «Havolasi bor har kim» ruxsatini bering");
        url = "https://drive.usercontent.google.com/download?" + q.map(m => m[1] + "=" + encodeURIComponent(m[2])).join("&");
      }
      throw Error("Drive'dan yuklab bo'lmadi");
    } finally { clearInterval(iv); }
  }
  function estScale(file) {
    const fd = fs.openSync(file, "r");
    const b = Buffer.alloc(4 << 20);
    let w = 0, h = 0, pos = 0, tail = "";
    try {
      for (;;) {
        const n = fs.readSync(fd, b, 0, b.length, pos);
        if (!n) break;
        pos += n;
        const t = tail + b.toString("latin1", 0, n);
        for (const m of t.matchAll(/\/MediaBox\s*\[\s*([\d.\-]+)\s+([\d.\-]+)\s+([\d.\-]+)\s+([\d.\-]+)\s*\]/g)) {
          w = Math.max(w, m[3] - m[1]);
          h = Math.max(h, m[4] - m[2]);
        }
        tail = t.slice(-200);
      }
    } finally { fs.closeSync(fd); }
    if (!(w > 0 && h > 0)) return 1.5;
    return Math.max(0.2, Math.min(MAXW / w, 3, Math.sqrt(PDFPX / (w * h)), 30000 / h));
  }

  function dispatchToPC(s, f) {
    return new Promise((resolve, reject) => {
      const id = crypto.randomBytes(8).toString("hex");
      const job = {
        id,
        s,
        f,
        status: "queued",
        mode: f.raw ? "raw" : "chapter",
        cut: f.raw ? false : (s.mg && s.mg.type != "Manga"),
        resolve: v => { clearInterval(job.iv); pcJobs.delete(id); resolve(v); },
        reject: e => { clearInterval(job.iv); pcJobs.delete(id); reject(e); },
        iv: setInterval(() => {
          if (!pcOnline()) job.reject(new Error("PC_LOST"));
        }, 5000)
      };
      pcJobs.set(id, job);
      note(f, `💻 «${esc(f.name)}»: kompyuterga uzatildi, kutilmoqda...`, true);
    });
  }

  async function prepLocal(s, f) {
    s.dir = s.dir || fs.mkdtempSync(path.join(os.tmpdir(), "ax-"));
    const cut = s.mg.type != "Manga";
    const nm = esc(f.name);
    f.out = [];
    const add = async png => {
      for (const x of await slices(png, cut)) {
        const p = path.join(s.dir, `${f.mid}-${f.out.length}.webp`);
        fs.writeFileSync(p, x.buf);
        f.out.push({ p, w: x.w, h: x.h, size: x.buf.length });
      }
    };
    const file = path.join(s.dir, f.mid + ".src");
    note(f, `⬇️ «${nm}»: yuklab olinmoqda...`, true);
    if (f.kind == "drive") await driveGet(f.did, file, f);
    else await dlToFile(f, file);
    const fd = fs.openSync(file, "r");
    const hd = Buffer.alloc(5);
    fs.readSync(fd, hd, 0, 5, 0);
    fs.closeSync(fd);
    note(f, `✅ «${nm}»: yuklab olindi (${(fs.statSync(file).size / 1048576).toFixed(1)} MB). Ochilmoqda...`, true);
    if (hd.toString("latin1") != "%PDF-") {
      if (hd[0] == 0x50 && hd[1] == 0x4b) throw Error("ZIP qo'llab-quvvatlanmaydi");
      await add(fs.readFileSync(file));
      fs.rmSync(file, { force: true });
      freeMem();
    } else {
      const pf = file + ".pdf";
      fs.renameSync(file, pf);
      const { pdf } = await import("pdf-to-img");
      let sc = estScale(pf);
      for (let t = 0; ; t++) {
        let doc = await pdf(pf, { scale: sc });
        const totalPg = doc.length || 0;
        let pg = 0;
        try {
          for await (const png of doc) {
            await add(png);
            pg++;
            note(f, `⚙️ «${nm}»: sahifa ${pg}/${totalPg || "?"} tayyorlandi (${f.out.length} bo'lak)`);
            if (pg % 8 === 0) freeMem();
          }
          break;
        } catch (e) {
          if (t >= 4 || !/too big|invalid value|size/i.test(e.message)) throw e;
          f.out = [];
          sc = Math.max(0.2, sc * 0.7);
          note(f, `⚙️ «${nm}»: sahifalar katta, masshtab kichraytirilmoqda (${sc.toFixed(2)})...`, true);
        } finally {
          if (doc && doc.destroy) { try { await doc.destroy(); } catch (e) {} }
          doc = null;
          freeMem();
        }
      }
      fs.rmSync(pf, { force: true });
      freeMem();
    }
    note(f, `✓ «${nm}»: ${f.out.length} bo'lak (${(f.out.reduce((a, x) => a + x.size, 0) / 1048576).toFixed(1)} MB)`, true);
  }

  async function prep(s, f) {
    if (f.raw) {
      if (!pcOnline()) throw Error("Kompyuter (PC Worker) offline! Avval kompyuterda pc-worker.js ni yoqing.");
      await dispatchToPC(s, f);
      return;
    }
    if (pcOnline()) {
      try {
        await dispatchToPC(s, f);
        return;
      } catch (e) {
        if (e.message !== "PC_LOST") throw e;
        note(f, `⚠️ Kompyuter bilan aloqa uzildi, Render serveri o'zi davom ettirmoqda...`, true);
      }
    }
    if (f.kind === "pdf") {
      await dispatchUploadToGitHub(s, f);
      f.ghDispatched = true;
      f.out = [];
      note(f, `🚀 «${esc(f.name)}»: GitHub Actions (7 GB RAM) ga yuborildi.`, true);
      return;
    }
    return prepLocal(s, f);
  }

  async function onRawDownload(id, s, m) {
    if (!pcOnline()) {
      return say(id, "⚪️ <b>Kompyuter (PC Worker) ulanmagan!</b>\nAvval kompyuterda <code>pc-worker.js</code> ni yoqing, keyin faylni tashlang.");
    }
    let fid, name, size, kind;
    if (m.photo) {
      const p = m.photo[m.photo.length - 1];
      fid = p.file_id;
      size = p.file_size || 0;
      name = `rasm_${Date.now()}.jpg`;
      kind = "raw";
    } else if (m.video) {
      fid = m.video.file_id;
      size = m.video.file_size || 0;
      name = m.video.file_name || `video_${Date.now()}.mp4`;
      kind = "raw";
    } else if (m.audio) {
      fid = m.audio.file_id;
      size = m.audio.file_size || 0;
      name = m.audio.file_name || `audio_${Date.now()}.mp3`;
      kind = "raw";
    } else {
      const d = m.document;
      fid = d.file_id;
      size = d.file_size || 0;
      name = d.file_name || `fayl_${Date.now()}`;
      kind = "raw";
    }
    if (size > LIMIT) return say(id, `❌ «${esc(name)}» ${Math.round(LIMIT / 1048576)} MB dan katta.`);
    const f = { chat: id, mid: m.message_id, fid, name, kind, size, raw: true };
    const r = await say(id, `📥 «${esc(name)}» kompyuterga yuklash navbatiga qo'shildi...`);
    f.pm = r && r.message_id;
    s.q = s.q.then(() => prep(s, f)).catch(e => {
      note(f, `❌ «${esc(name)}»: ${esc(e.message)}`, true);
    });
  }

  async function onFile(id, s, m) {
    if (s.step === "pc_dl") return onRawDownload(id, s, m);
    if (s.step != "files") {
      return say(id, s.step == "num" ? "Avval bob raqamini kiriting." : s.step == "vip" ? "Avval bob turini tanlang: «Obuna» yoki «Bepul» (yuqoridagi tugmalar)." : "Avval havola kiriting (yoki kompyuterga fayl yuklash uchun /yuklash bosing).");
    }
    let fid, name, size, kind;
    if (m.photo && !s.warnedPhoto) {
      s.warnedPhoto = 1;
      say(id, "⚠️ Rasm «foto» sifatida keldi: Telegram uni avtomatik siqadi va sifat tushadi. Eng yaxshi sifat uchun rasmni «Fayl» (Send as File / 📎 → File) qilib yuboring.");
    }
    if (m.photo) {
      const pp = m.photo[m.photo.length - 1];
      if (pp.height / pp.width > 2.2 || pp.width / pp.height > 2.2) {
        return say(id, "❌ Bu rasm uzun va «foto» sifatida keldi: Telegram uni kichraytirib yuborgan, shuning uchun xira bo'ladi. Iltimos, uni «Fayl» (📎 → File) qilib qayta yuboring.");
      }
      fid = pp.file_id;
      size = pp.file_size || 0;
      name = "foto";
      kind = "img";
    } else {
      const d = m.document;
      const mt = d.mime_type || "";
      fid = d.file_id;
      size = d.file_size || 0;
      name = d.file_name || "fayl";
      kind = /pdf/i.test(mt) || /\.pdf$/i.test(name) ? "pdf" : /^image\//.test(mt) || /\.(jpe?g|png|webp)$/i.test(name) ? "img" : "";
    }
    if (!kind) return say(id, "Bu fayl turi qo'llab-quvvatlanmaydi. PDF, JPG, PNG yoki WEBP yuboring.");
    if (size > LIMIT) return say(id, `«${esc(name)}» 2 GB dan katta. Google Drive havolasini yuboring.`);
    enqueue(id, s, { mid: m.message_id, fid, name, kind, size, out: null });
  }
  function enqueue(id, s, f) {
    f.chat = id;
    s.files.push(f);
    s.pending++;
    clearTimeout(s.t);
    const modeTag = pcOnline() ? "💻 PC Worker" : (f.kind === "pdf" ? "🚀 GitHub Actions" : "☁️ Render");
    say(id, `📥 «${esc(f.name)}» qabul qilindi${f.size ? ` (${(f.size / 1048576).toFixed(1)} MB)` : ""} [${modeTag}]. Navbatda: ${s.pending}`).then(r => { f.pm = r && r.message_id; });
    s.q = s.q.then(() => prep(s, f))
      .catch(e => {
        console.error("prep:", e);
        f.out = null;
        s.errs.push(`${f.name}: ${e.message}`);
        s.files = s.files.filter(x => x !== f);
        if (s.multi) s.failed = true;
        note(f, `❌ «${esc(f.name)}»: ${esc(e.message)}`, true);
      })
      .then(() => {
        freeMem();
        s.pending--;
        if (!s.pending) s.t = setTimeout(() => status(id, s), 2000);
      });
  }
  function status(id, s) {
    if (SS.get(id) !== s || s.pending || s.busy) return;
    if (s.files.some(f => f.ghDispatched)) {
      return say(
        id,
        "🚀 Fayl(lar) GitHub Actions (7 GB RAM) ga kesish uchun yuborildi.\nYakunlangach pastdagi tugmani bosib draftlarni tekshiring va «Saqlash ✓» bilan saytga qo'shing.",
        DRAFTKB
      );
    }
    const ok = s.files.filter(f => f.out);
    const n = ok.reduce((a, f) => a + f.out.length, 0);
    const mbVal = (ok.reduce((a, f) => a + f.out.reduce((b, x) => b + (x.size || 0), 0), 0) / 1048576).toFixed(1);
    const errs = s.errs.splice(0);
    const head = (ok.length
      ? (s.multi ? `Tayyor ✓ ${ok.length} fayl = ${ok.length} bob (${s.num}-bobdan) · ${n} bo'lak (${mbVal} MB)` : `Tayyor ✓ ${ok.length} fayl → ${n} bo'lak (${mbVal} MB)`)
      : "Tayyor fayl yo'q") + (s.multi && s.failed ? "\n⚠️ Xatoli fayl bor: raqamlar siljimasligi uchun /cancel qilib qaytadan boshlang." : "");
    say(id, head + (errs.length ? `\n⚠️ Xato: ${errs.map(esc).join("; ")}` : "") + (ok.length ? "\nYana fayl yuborishingiz yoki saqlashingiz mumkin." : "\nFaylni qayta yuboring yoki Google Drive havolasini tashlang."), ok.length ? SAVEKB : [[{ text: "Bekor ✕", callback_data: "cancel" }]]);
  }

  async function up(buf) {
    if (!store) throw Error("R2 ulanmagan (store yo'q)");
    return store.put("p/" + Date.now().toString(36) + "-" + crypto.randomBytes(6).toString("hex") + ".webp", buf, "image/webp");
  }
  async function saveMulti(id, s) {
    const files = s.files.filter(f => f.out && f.out.length).sort((a, b) => a.mid - b.mid);
    if (!files.length) return say(id, "Saqlash uchun tayyor fayl yo'q. Fayl yuboring.");
    if (s.failed) return say(id, "⚠️ Xatoli fayl bor: raqamlar siljib ketmasligi uchun /cancel bilan bekor qilib, havolani qayta yuboring.");
    files.forEach((f, i) => { if (f.n == null) f.n = s.num + i; });
    const todo = files.filter(f => !f.done);
    const done = [];
    s.busy = true;
    try {
      const cur = await M.findOne({ _id: s.mg._id });
      if (!cur) throw Error("Manga topilmadi");
      const have = new Set((cur.chapters || []).map(c => c.num));
      todo.forEach(f => { if (have.has(f.n)) throw Error(`${f.n}-bob allaqachon mavjud`); });
      if (!store && todo.some(f => f.out.some(x => !x.u))) throw Error("R2 ulanmagan");
      for (const f of todo) {
        const n = f.n;
        const all = f.out;
        const noteMsg = await say(id, `📤 ${n}-bob R2 ga yuklanmoqda: 0/${all.length}`);
        const urls = [];
        let k = 0, dn = 0, fail = null, last = 0;
        const worker = async () => {
          while (k < all.length && !fail) {
            const j = k++;
            try {
              if (all[j].u) {
                urls[j] = all[j].u;
              } else {
                const buf = fs.readFileSync(all[j].p);
                let u, er;
                for (let t = 0; t < 3 && !u; t++) { try { u = await up(buf); } catch (e) { er = e; } }
                if (!u) throw er;
                urls[j] = u;
              }
              dn++;
              if (noteMsg && Date.now() - last > 3000) {
                last = Date.now();
                edit(id, noteMsg.message_id, `📤 ${n}-bob R2 ga yuklanmoqda: ${dn}/${all.length}`);
              }
            } catch (e) { fail = e; }
          }
        };
        await Promise.all([worker(), worker(), worker()]);
        if (fail) throw fail;
        const cid = Date.now();
        await P.insertOne({ _id: cid, mid: s.mg._id, pages: all.map((x, j) => ({ u: urls[j], w: x.w, h: x.h })) });
        await M.updateOne({ _id: s.mg._id }, { $push: { chapters: { id: cid, num: n, vol: 0, season: 0, title: "", vip: s.vip ? 1 : 0, at: cid } } });
        if (notifyChapter) notifyChapter(s.mg, { num: n });
        f.done = true;
        done.push(n);
        if (noteMsg) edit(id, noteMsg.message_id, `✓ ${n}-bob yuklandi (${all.length} bo'lak)`);
      }
      const link = (SITE ? SITE + "/" : "animanxwa://") + `${s.mg.type.toLowerCase()}/${slug(s.mg.title) || s.mg._id}/${done[0]}`;
      await say(id, `${esc(s.mg.title)} ga\n<b>${done.length} ta bob yuklandi ✓</b> (${done[0]}–${done[done.length - 1]})\nHavola: ${link}`);
      reset(id);
    } catch (e) {
      s.busy = false;
      say(id, "Xato: " + esc(e.message) + (done.length ? `\nShu safar yuklangan boblar: ${done.join(", ")}. Qolganlarini «Saqlash ✓» bilan davom ettiring.` : "\nQayta urinish uchun «Saqlash ✓» ni bosing."), SAVEKB);
    }
  }
  async function save(id, s) {
    if (s.multi) return saveMulti(id, s);
    const all = s.files.filter(f => f.out).sort((a, b) => a.mid - b.mid).flatMap(f => f.out);
    if (!all.length) return say(id, "Saqlash uchun tayyor fayl yo'q. Fayl yuboring.");
    s.busy = true;
    const noteMsg = await say(id, `R2 ga yuklanmoqda: 0/${all.length}`);
    try {
      const cur = await M.findOne({ _id: s.mg._id });
      if (!cur) throw Error("Manga topilmadi");
      if ((cur.chapters || []).some(c => c.num == s.num)) throw Error(`${s.num}-bob allaqachon mavjud`);
      if (!store && all.some(x => !x.u)) throw Error("R2 ulanmagan");
      const urls = [];
      let k = 0, done = 0, fail = null, last = 0;
      const worker = async () => {
        while (k < all.length && !fail) {
          const i = k++;
          try {
            if (all[i].u) {
              urls[i] = all[i].u;
            } else {
              const buf = fs.readFileSync(all[i].p);
              let u, er;
              for (let t = 0; t < 3 && !u; t++) { try { u = await up(buf); } catch (e) { er = e; } }
              if (!u) throw er;
              urls[i] = u;
            }
            done++;
            if (noteMsg && Date.now() - last > 3000) {
              last = Date.now();
              edit(id, noteMsg.message_id, `R2 ga yuklanmoqda: ${done}/${all.length}`);
            }
          } catch (e) { fail = e; }
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      if (fail) throw fail;
      const cid = Date.now();
      await P.insertOne({ _id: cid, mid: s.mg._id, pages: all.map((x, i) => ({ u: urls[i], w: x.w, h: x.h })) });
      await M.updateOne({ _id: s.mg._id }, { $push: { chapters: { id: cid, num: s.num, vol: 0, season: 0, title: "", vip: s.vip ? 1 : 0, at: cid } } });
      if (notifyChapter) notifyChapter(s.mg, { num: s.num });
      const link = (SITE ? SITE + "/" : "animanxwa://") + `${s.mg.type.toLowerCase()}/${slug(s.mg.title) || s.mg._id}/${s.num}`;
      await say(id, `${esc(s.mg.title)} ga\n<b>${s.num}-bob yuklandi ✓</b>\nHavola: ${link}`);
      reset(id);
    } catch (e) {
      s.busy = false;
      say(id, "Xato: " + esc(e.message) + "\nQayta urinish uchun «Saqlash ✓» ni bosing.", SAVEKB);
    }
  }

  function setNum(id, s, t) {
    if (!s.mg) return say(id, "Avval havola kiriting.");
    const n = parseFloat(String(t).replace(",", "."));
    if (!isFinite(n) || n < 0) return say(id, "Raqam kiriting (masalan: 4).");
    if (!s.multi && (s.mg.chapters || []).some(c => c.num == n)) return say(id, `${n}-bob allaqachon mavjud. Boshqa raqam kiriting.`);
    s.num = n;
    s.step = "vip";
    return say(id, `<b>${esc(s.mg.title)}</b> — <b>${n}-bob${s.multi ? " (va keyingilari)" : ""}</b>\nBob turi qanday bo'lsin?`, [[{ text: "🔒 Obuna", callback_data: "vip:1" }, { text: "🆓 Bepul", callback_data: "vip:0" }]]);
  }
  function askFiles(id, s) {
    const n = s.num;
    const tag = s.vip ? "🔒 Obuna" : "🆓 Bepul";
    const limGb = (LIMIT / (1024 * 1024 * 1024)).toFixed(0);
    const modeInfo = pcOnline() ? "💻 <b>PC Worker online</b>" : "🚀 <b>GitHub Actions / R2 rejimi</b>";
    if (s.multi) {
      return say(id, `📚 <b>${esc(s.mg.title)}</b> — ko'p bob rejimi (${tag}): <b>${n}-bobdan</b> boshlanadi.\n${modeInfo}\nPDF fayllarni yuboring (limit: ${limGb} GB). Tugagach «Saqlash ✓» ni bosing.`);
    }
    return say(id, `<b>${esc(s.mg.title)}</b> — <b>${n}-bob</b> (${tag})\n${modeInfo}\nPDF yoki rasmlarni yuboring (limit: ${limGb} GB) yoki Google Drive havolasini tashlang.`);
  }

  const TU = db && db.collection("tgusers");
  const PQ = db && db.collection("payreq");
  const SITEBASE = SITE || "https://zerion.uz";
  const p2 = n => String(n).padStart(2, "0");
  const fd = ts => { const d = new Date(ts + 5 * 36e5); return p2(d.getUTCDate()) + "." + p2(d.getUTCMonth() + 1) + "." + d.getUTCFullYear(); };
  const setSt = (id, st, extra) => TU.updateOne({ _id: id }, { $set: { st, ...(extra || {}) } });
  const TARIFFS0 = [
    { id: "t7", name: "7 kunlik test", price: 5000, coins: 500 },
    { id: "t30", name: "1 oylik", price: 10000, coins: 1500 },
    { id: "t60", name: "2 oylik", price: 18000, coins: 2500 },
    { id: "t90", name: "3 oylik", price: 27000, coins: 5000 },
    { id: "t180", name: "6 oylik", price: 55000, coins: 10000 },
    { id: "t365", name: "1 yillik", price: 100000, coins: 22000 }
  ];
  const getTariffs = async () => { const d = await C.findOne({ _id: "coin" }); return (d && d.v && d.v.tariffs) || TARIFFS0; };
  const money = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  async function grantCoins(uid, n) {
    const ACC = db.collection("acc");
    const a = uid ? await ACC.findOne({ uid }) : null;
    if (a) await ACC.updateOne({ _id: a._id }, { $inc: { "w.p": n } });
    else await D.updateOne({ _id: uid }, { $inc: { cp: n } }, { upsert: true });
  }
  const payCfg = async () => (await C.findOne({ _id: "pay" })) || {};
  async function sendPayInfo(id) {
    const c = await payCfg();
    const kb = { inline_keyboard: [[{ text: "To'ladim✅", callback_data: "paid" }]] };
    if (c.photo) return tg("sendPhoto", { chat_id: id, photo: c.photo, caption: c.caption || "", reply_markup: kb });
    return tg("sendMessage", { chat_id: id, text: c.caption || "To'lov ma'lumoti hali kiritilmagan. Iltimos, admin bilan bog'laning: https://telegram.me/Shadow_Sxi", reply_markup: kb });
  }
  async function grant(adminId, req, days) {
    const d = await D.findOne({ _id: req.uid });
    const from = Math.max(Date.now(), (d && d.premium) || 0);
    const until = from + days * 864e5;
    await D.updateOne({ _id: req.uid }, { $set: { premium: until } }, { upsert: true });
    return until;
  }
  async function payHandle(u) {
    if (!TU) return false;
    if (u.callback_query) {
      const q = u.callback_query;
      const from = q.from.id;
      const data = q.data || "";
      const cid = q.message && q.message.chat.id;
      if (!/^(paid|skip|g:|gc:|d:|tf:)/.test(data) || !cid) return false;
      tg("answerCallbackQuery", { callback_query_id: q.id }).catch(() => {});
      if (data == "paid") {
        await TU.updateOne({ _id: cid }, { $set: { st: "chek" }, $setOnInsert: { first: Date.now() } }, { upsert: true });
        await say(cid, "Chekni yuboring (rasm, fayl yoki video).");
        return true;
      }
      if (data == "skip") {
        const t = await TU.findOne({ _id: cid });
        if (t && t.st == "izoh") await finishReq(cid, t, "");
        return true;
      }
      if (data.startsWith("tf:")) {
        const tf = (await getTariffs()).find(x => x.id == data.slice(3));
        if (data == "tf:_") { await sendPayInfo(cid); return true; }
        if (!tf) { await say(cid, "Paket topilmadi, /start dan qayta boshlang."); return true; }
        await TU.updateOne({ _id: cid }, { $set: { tf }, $setOnInsert: { first: Date.now() } }, { upsert: true });
        await say(cid, `🪙 <b>${esc(tf.name)}</b>: ${tf.coins} tanga\nNarxi: <b>${money(tf.price)} so'm</b>\n\nPastdagi ma'lumot bo'yicha to'lov qiling, so'ng «To'ladim» ni bosing.`);
        await sendPayInfo(cid);
        return true;
      }
      if (!ADMINS.has(String(from))) return true;
      const rid = data.slice(data.startsWith("gc:") ? 3 : 2);
      const req = await PQ.findOne({ _id: rid });
      if (!req) { await say(cid, "So'rov topilmadi."); return true; }
      if (req.status != "new") {
        await say(cid, "Bu chek allaqachon ko'rib chiqilgan: " + (req.status == "done" ? "obuna berilgan ✅" : "bekor qilingan ✕"));
        return true;
      }
      if (data.startsWith("gc:")) {
        const n = (req.tf && req.tf.coins) || 0;
        if (!n) { await say(cid, "Bu so'rovda paket yo'q."); return true; }
        await grantCoins(req.uid, n);
        await PQ.updateOne({ _id: rid }, { $set: { status: "done", coins: n, by: from, end: Date.now() } });
        tg("editMessageReplyMarkup", { chat_id: cid, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
        await tg("sendMessage", {
          chat_id: req.tg,
          text: `Chekingiz qabul qilindi ✅\nHisobingizga <b>${n} tanga</b> qo'shildi 🪙`,
          parse_mode: "HTML",
          reply_markup: { inline_keyboard: [[{ text: "Ilovaga qaytish", url: SITEBASE + "/Profile" }]] }
        }).catch(() => {});
        await say(cid, `✅ Berildi: ${esc(req.name || "")} (ID ${req.uid}) — ${n} tanga.`);
        return true;
      }
      if (data.startsWith("g:")) {
        await TU.updateOne({ _id: cid }, { $set: { st: "days", req: rid, am: q.message.message_id }, $setOnInsert: { first: Date.now() } }, { upsert: true });
        await say(cid, "Necha kunga bermoqchisiz foydalanuvchiga obunani?\n(faqat raqam yozing, masalan: 30 · bekor qilish: /cancel)");
        return true;
      }
      await PQ.updateOne({ _id: rid }, { $set: { status: "denied", by: from, end: Date.now() } });
      tg("editMessageReplyMarkup", { chat_id: cid, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
      await tg("sendMessage", {
        chat_id: req.tg,
        text: "Chekingiz qabul qilinmadi\nChekingiz soxta yoki umuman chek bo'lmagan bo'lsa kerak!\nIlovaga kiring va qayta Obuna olish tugmasini bosing",
        reply_markup: { inline_keyboard: [[{ text: "Profilga kirish", url: SITEBASE + "/Profile" }]] }
      }).catch(() => {});
      await say(cid, "✕ Bekor qilindi, foydalanuvchiga xabar yuborildi.");
      return true;
    }
    const m = u.message;
    if (!m || !m.from || m.chat.type !== "private") return false;
    const id = m.chat.id;
    const text = (m.text || "").trim();
    const adm = ADMINS.has(String(m.from.id));
    const t = await TU.findOne({ _id: id });
    const lm = /^\/start\s+L_([a-f0-9]{16,40})\s*$/i.exec(text);
    if (lm) {
      const ACC = db.collection("acc");
      const ACODE = db.collection("acode");
      const doc = await ACODE.findOne({ _id: "tg:" + lm[1].toLowerCase() });
      if (!doc) { await say(id, "Kirish so'rovi eskirgan. Ilovada «Telegram orqali kirish» ni qaytadan bosing."); return true; }
      const name = [m.from.first_name, m.from.last_name].filter(Boolean).join(" ") || m.from.username || "Foydalanuvchi";
      const sub = "tg" + m.from.id;
      let pic = "";
      try {
        if (store) {
          const ph = await tg("getUserProfilePhotos", { user_id: m.from.id, limit: 1 });
          const sz = ph.photos && ph.photos[0];
          if (sz && sz.length) {
            const f = await tg("getFile", { file_id: sz[sz.length - 1].file_id });
            const rr = await fetch("https://api.telegram.org/file/bot" + TOKEN + "/" + f.file_path);
            if (rr.ok) pic = await store.put("av/" + m.from.id + "-" + Date.now().toString(36) + ".jpg", Buffer.from(await rr.arrayBuffer()), "image/jpeg");
          }
        }
      } catch (e) { console.error("avatar:", e.message); }
      await ACC.updateOne({ _id: sub }, { $set: { name, tg: m.from.id, username: m.from.username || "", email: "", at: Date.now(), ...(pic ? { picture: pic } : {}) }, $setOnInsert: { first: Date.now() } }, { upsert: true });
      await ACODE.updateOne({ _id: doc._id }, { $set: { done: true, sub } });
      await TU.updateOne({ _id: m.from.id }, { $set: { uid: doc.uid, name, username: m.from.username || "" }, $setOnInsert: { first: Date.now() } }, { upsert: true });
      await say(id, "✅ Kirish tasdiqlandi, <b>" + esc(name) + "</b>!\nEndi AniManxwa ilovasiga qayting, u o'zi kiradi.");
      return true;
    }
    const sm = /^\/start\s+Obuna_(\d{10,40})\s*$/i.exec(text);
    if (sm) {
      await TU.updateOne({ _id: id }, { $set: { uid: sm[1], name: [m.from.first_name, m.from.last_name].filter(Boolean).join(" "), username: m.from.username || "", st: null, at: Date.now() }, $setOnInsert: { first: Date.now() } }, { upsert: true });
      const tfs = await getTariffs();
      await TU.updateOne({ _id: id }, { $unset: { tf: "" } });
      await say(id, "🪙 <b>Tanga sotib olish</b>\nBitta tanga = bitta bob. Paketni tanlang:", [...tfs.map(x => [{ text: `${x.name} — ${x.coins} tanga — ${money(x.price)} so'm`, callback_data: "tf:" + x.id }]), [{ text: "To'lovni to'g'ridan-to'g'ri qilaman", callback_data: "tf:_" }]]);
      return true;
    }
    if (adm && /^\/tolov\b/i.test(text)) {
      await TU.updateOne({ _id: id }, { $set: { st: "payimg" }, $setOnInsert: { first: Date.now() } }, { upsert: true });
      const c = await payCfg();
      await say(id, "💳 To'lov ma'lumotini sozlash: rasm yuboring (karta rasmi), rasm tagiga (izoh) karta raqami va ko'rsatmani yozing. Bekor qilish: /cancel" + (c.caption ? "\n\nHozirgi matn:\n" + esc(c.caption) : ""));
      return true;
    }
    const om = adm && /^\/obuna\s+(\d{10,40})\s+(\d{1,4})\s*$/i.exec(text);
    if (om) {
      const until = await grant(id, { uid: om[1] }, +om[2]);
      await say(id, `✅ ${om[1]} ga ${om[2]} kunga obuna berildi (${fd(until)} gacha).`);
      return true;
    }
    if (adm && /^\/cancel/i.test(text) && t && t.st) {
      await setSt(id, null);
      await say(id, "Bekor qilindi.");
      return true;
    }
    if (t && t.st == "payimg" && adm) {
      if (!m.photo) { await say(id, "Rasm yuboring (izohi bilan)."); return true; }
      await C.updateOne({ _id: "pay" }, { $set: { photo: m.photo[m.photo.length - 1].file_id, caption: (m.caption || "").slice(0, 1000) } }, { upsert: true });
      await setSt(id, null);
      await say(id, "✅ To'lov ma'lumoti saqlandi. Foydalanuvchilarga shunday ko'rinadi:");
      await sendPayInfo(id);
      return true;
    }
    if (t && t.st == "days" && adm) {
      const n = /^\d{1,4}$/.test(text) ? +text : 0;
      if (n < 1) { await say(id, "Kun sonini raqam bilan yozing (1 dan 3650 gacha). Bekor qilish: /cancel"); return true; }
      const req = await PQ.findOne({ _id: t.req });
      await setSt(id, null);
      if (!req || req.status != "new") { await say(id, "Bu chek allaqachon ko'rib chiqilgan."); return true; }
      const until = await grant(id, req, n);
      await PQ.updateOne({ _id: req._id }, { $set: { status: "done", days: n, until, by: m.from.id, end: Date.now() } });
      if (t.am) tg("editMessageReplyMarkup", { chat_id: id, message_id: t.am, reply_markup: { inline_keyboard: [] } }).catch(() => {});
      await tg("sendMessage", { chat_id: req.tg, text: `Chekingiz qabul qilindi ✅, Sizga ${n}-kunga obuna berildi\nObuna ${fd(until)} gacha amal qiladi.` }).catch(() => {});
      await say(id, `✅ Berildi: ${esc(req.name || "")} (ID ${req.uid}) — ${n} kun, ${fd(until)} gacha.`);
      return true;
    }
    if (t && t.st == "chek") {
      const k = m.photo ? "photo" : m.document ? "document" : m.video ? "video" : m.video_note ? "video" : "";
      if (!k) { await say(id, "Chekni rasm, fayl yoki video qilib yuboring."); return true; }
      await setSt(id, "izoh", { cm: m.message_id });
      await say(id, "Adminga berilishi kerak bo'lgan tushuntirish bo'lsa yozing", [[{ text: "O'tkazib yuborish", callback_data: "skip" }]]);
      return true;
    }
    if (t && t.st == "izoh") {
      if (!text) { await say(id, "Matn yozing yoki «O'tkazib yuborish» ni bosing.", [[{ text: "O'tkazib yuborish", callback_data: "skip" }]]); return true; }
      await finishReq(id, t, text.slice(0, 600));
      return true;
    }
    if (!adm) {
      if (text && !text.startsWith("/start")) await say(id, "Obuna olish uchun ilovada Profil → «Obuna olish» tugmasini bosing.");
      else if (/^\/start/i.test(text)) await say(id, "Salom! 👋 AniManxwa botiga xush kelibsiz.\nObuna olish uchun ilovada Profil → «Obuna olish» tugmasini bosing.");
      return true;
    }
    return false;
  }
  async function finishReq(id, t, comment) {
    const rid = crypto.randomBytes(5).toString("hex");
    const d = t.uid ? await D.findOne({ _id: t.uid }) : null;
    await PQ.insertOne({ _id: rid, tf: t.tf || null, tg: id, uid: t.uid || "", name: t.name || "", username: t.username || "", comment, status: "new", at: Date.now() });
    await setSt(id, null);
    await say(id, t.tf ? "Chekingiz qabul qilindi, 1-2 soatlarda hisobingizga tangalar qo'shib beriladi" : "Chekingiz qabul qilindi, 1-2 soatlarda hisobingizga obuna o'rnatib beriladi");
    const cap = `🧾 Yangi chek\nFoydalanuvchi: ${t.name || "-"}${t.username ? " (@" + t.username + ")" : ""}\nTelegram ID: ${id}\nIlova ID: ${t.uid || "-"}\nHozirgi obuna: ${d && d.premium > Date.now() ? fd(d.premium) + " gacha" : "yo'q"}\n${t.tf ? "Paket: " + t.tf.name + " — " + t.tf.coins + " tanga — " + t.tf.price + " so'm\n" : ""}Izoh: ${comment || "-"}`;
    const kb = { inline_keyboard: [...(t.tf ? [[{ text: `✅ ${t.tf.coins} tanga ber`, callback_data: "gc:" + rid }]] : []), [{ text: "Obuna berish (kun)", callback_data: "g:" + rid }, { text: "Bekor qilish", callback_data: "d:" + rid }]] };
    for (const a of ADMINS) {
      tg("copyMessage", { chat_id: a, from_chat_id: id, message_id: t.cm, caption: cap.slice(0, 1000), reply_markup: kb })
        .catch(e => { console.error("chek:", e.message); say(a, cap, kb.inline_keyboard); });
    }
  }

  const RLS = new Map();
  const RLC = db && db.collection("reels");
  const rx = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  async function reelFinish(id, st, mid) {
    RLS.delete(id);
    const mg = await M.findOne({ _id: mid }, { projection: { title: 1 } });
    if (!mg) return say(id, "Manga topilmadi.");
    await say(id, "⏳ Video R2 ga yuklanmoqda...");
    const tmp = path.join(os.tmpdir(), "rl-" + Date.now() + "-" + crypto.randomBytes(4).toString("hex"));
    try {
      await dlToFile({ chat: id, mid: st.mid, fid: st.fid, size: st.size, name: "reels" }, tmp);
      const ct = /webm/.test(st.mime) ? "video/webm" : "video/mp4";
      const buf = fs.readFileSync(tmp);
      const src = await store.put("r/" + Date.now().toString(36) + "-" + crypto.randomBytes(5).toString("hex") + (ct == "video/webm" ? ".webm" : ".mp4"), buf, ct);
      const lines = String(st.cap || "").split("\n").map(x => x.trim()).filter(Boolean);
      await RLC.insertOne({ _id: crypto.randomBytes(6).toString("hex"), mid, src, title: (lines[0] || "").slice(0, 100), text: lines.slice(1).join(" ").slice(0, 300), likes: 0, views: 0, at: Date.now() });
      await say(id, `✅ Reels qo'shildi: <b>${esc(mg.title)}</b>`);
    } catch (e) { console.error("reel:", e.message); await say(id, "❌ Xato: " + esc(e.message)); }
    finally { fs.rm(tmp, { force: true }, () => {}); freeMem(); }
  }
  async function reelLink(u) {
    const m = u.message;
    if (!m || !m.text || !m.chat || m.chat.type !== "private" || !RLC) return false;
    const x = /\/reels\/([a-f0-9]{6,20})/i.exec(m.text);
    if (!x) return false;
    const id = m.chat.id;
    const rl = await RLC.findOne({ _id: x[1].toLowerCase(), status: { $ne: "pending" } });
    if (!rl) { await say(id, "Bu reels topilmadi yoki o'chirilgan."); return true; }
    const mg = await M.findOne({ _id: rl.mid }, { projection: { title: 1, type: 1, age: 1 } });
    if (mg && mg.age >= 18 && !ADMINS.has(String(m.from.id))) { await say(id, "Bu video faqat 18+ foydalanuvchilar uchun. Ilovada ko'ring."); return true; }
    const sl = String((mg && mg.title) || "").toLowerCase().replace(/[ʻ'’‘`]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    const cap = ("🎬 " + ((mg && mg.title) || "") + (rl.title ? " — " + rl.title : "") + (mg ? "\n📖 O'qish: " + SITEBASE + "/" + String(mg.type || "manga").toLowerCase() + "/" + sl + "/" : "")).slice(0, 1000);
    try {
      let size = 0;
      try { size = +((await fetch(rl.src, { method: "HEAD" })).headers.get("content-length") || 0); } catch (e) {}
      if (size && size <= 20 * 1024 * 1024) {
        await tg("sendVideo", { chat_id: id, video: rl.src, caption: cap, supports_streaming: true });
      } else if (size && size <= 49 * 1024 * 1024) {
        const buf = Buffer.from(await (await fetch(rl.src)).arrayBuffer());
        const fd = new FormData();
        fd.append("chat_id", String(id));
        fd.append("caption", cap);
        fd.append("supports_streaming", "true");
        fd.append("video", new Blob([buf], { type: "video/mp4" }), "reels.mp4");
        const r = await fetch("https://api.telegram.org/bot" + TOKEN + "/sendVideo", { method: "POST", body: fd });
        if (!r.ok) throw Error("Telegram: " + r.status);
      } else {
        await say(id, cap + "\n\nVideo juda katta, Telegram'ga yuborib bo'lmadi: " + esc(rl.src));
      }
    } catch (e) { console.error("reelLink:", e.message); await say(id, cap + "\n\n" + esc(rl.src)); }
    return true;
  }
  async function reelHandle(u) {
    if (!store || !RLC) return false;
    if (u.callback_query) {
      const q = u.callback_query;
      const data = q.data || "";
      const id = q.message && q.message.chat.id;
      if (!/^rl:/.test(data) || !id) return false;
      tg("answerCallbackQuery", { callback_query_id: q.id }).catch(() => {});
      if (!ADMINS.has(String(q.from.id))) return true;
      const st = RLS.get(id);
      if (!st) { await say(id, "Sessiya tugagan, videoni qayta yuboring."); return true; }
      if (data == "rl:x") { RLS.delete(id); await say(id, "Bekor qilindi."); return true; }
      await reelFinish(id, st, +data.slice(3));
      return true;
    }
    const m = u.message;
    if (!m || m.chat.type !== "private" || !m.from || !ADMINS.has(String(m.from.id))) return false;
    const id = m.chat.id;
    const text = (m.text || "").trim();
    if (/^\/yuklash/i.test(text)) return false;
    const sCur = SS.get(id);
    if (sCur && sCur.step === "pc_dl") return false;
    const vid = m.video || (m.document && /^video\//.test(m.document.mime_type || "") ? m.document : null);
    if (vid && !SS.has(id)) {
      if ((vid.file_size || 0) > LIMIT) {
        await say(id, `❌ Video 2 GB dan katta. Kattaroq video uchun ilovadagi «＋ Reels» yoki zerion.uz/admin.html dan foydalaning.`);
        return true;
      }
      RLS.set(id, { mid: m.message_id, fid: vid.file_id, size: vid.file_size || 0, mime: vid.mime_type || "video/mp4", cap: m.caption || "" });
      await say(id, "🎬 Video qabul qilindi. Qaysi manga uchun? Nomini yozing (bekor qilish: /cancel).\nVideo izohining birinchi qatori sarlavha bo'ladi.");
      return true;
    }
    const st = RLS.get(id);
    if (!st) return false;
    if (/^\/cancel/i.test(text)) { RLS.delete(id); await say(id, "Bekor qilindi."); return true; }
    if (!text || text.startsWith("/")) return false;
    const l = await M.find({ title: { $regex: rx(text), $options: "i" } }, { projection: { title: 1, type: 1 } }).limit(8).toArray();
    if (!l.length) { await say(id, "Bunday manga topilmadi. Nomini boshqacha yozing yoki /cancel."); return true; }
    if (l.length == 1) { await reelFinish(id, st, l[0]._id); return true; }
    await say(id, "Qaysi biri?", [...l.map(x => [{ text: `${x.title} (${x.type})`, callback_data: "rl:" + x._id }]), [{ text: "Bekor qilish", callback_data: "rl:x" }]]);
    return true;
  }

  function isTranslateCallback(data) {
    return /^tr_/i.test(data || "");
  }
  function isTranslateCommand(text) {
    return /^\/(tarjima|tarjima_sozlash)\b/i.test((text || "").trim());
  }

  async function handle(u) {
    if (await reelLink(u).catch(e => (console.error("reelLink:", e), false))) return;
    if (await reelHandle(u).catch(e => (console.error("reel:", e), false))) return;
    if (await payHandle(u).catch(e => (console.error("pay:", e), false))) return;

    const q = u.callback_query;
    const m = u.message;
    const chatId = (q && q.message && q.message.chat.id) || (m && m.chat.id);
    const fromId = (q && q.from && q.from.id) || (m && m.from && m.from.id);
    const isAdmin = fromId && ADMINS.has(String(fromId));

    if (isAdmin && q && isTranslateCallback(q.data)) {
      reset(chatId);
      if (await translator.handleUpdate(u).catch(e => (console.error("translator:", e), false))) return;
    }
    if (isAdmin && m && m.chat.type === "private") {
      const text = (m.text || "").trim();
      if (isTranslateCommand(text)) {
        reset(chatId);
        if (await translator.handleUpdate(u).catch(e => (console.error("translator:", e), false))) return;
      }
      if (/^\/(start|cancel|yuklash|holat)\b/i.test(text) || /(manga|manhwa|manhua|novella)\/|[?&]s=/i.test(text)) {
        if (translator.cancel) translator.cancel(chatId);
      } else if (translator.isActive && translator.isActive(chatId)) {
        if (await translator.handleUpdate(u).catch(e => (console.error("translator:", e), false))) return;
      }
    }

    if (q) {
      tg("answerCallbackQuery", { callback_query_id: q.id }).catch(() => {});
      const id = q.message && q.message.chat.id;
      if (!id || !ADMINS.has(String(q.from.id))) return;
      const s = SS.get(id);
      const d = q.data || "";
      if (!s) return say(id, "Havola kiriting.");
      if (s.busy) return;
      if (d == "cancel") { reset(id); return say(id, "Bekor qilindi. Havola kiriting."); }
      if (d == "check_drafts") {
        if (s.pending) return say(id, "Hali tayyorlanmoqda, kuting...");
        const pulled = await pullWorkerDrafts(id, s);
        if (!pulled.length && !s.files.some(f => f.out && f.out.length)) {
          return say(id, "⏳ Hali tayyor draft topilmadi. GitHub Actions tugashini kuting va qayta bosing.", DRAFTKB);
        }
        return status(id, s);
      }
      if (d == "save") {
        if (s.pending) return say(id, "Hali tayyorlanmoqda, kuting...");
        if (!s.files.some(f => f.out && f.out.length)) {
          const pulled = await pullWorkerDrafts(id, s);
          if (!pulled.length) return say(id, "⏳ Hali tayyor draft topilmadi. GitHub Actions tugashini kuting.", DRAFTKB);
          return status(id, s);
        }
        return save(id, s);
      }
      if (d == "multi") {
        s.multi = true;
        s.step = "num";
        return say(id, "📚 <b>Ko'p bob rejimi</b>\nBoshlang'ich bob raqamini kiriting (masalan: 1). Yuboradigan har bir PDF alohida bob bo'ladi: birinchi fayl shu raqamdan, keyingilari ketma-ket.");
      }
      if (d.startsWith("num:")) { s.multi = false; return setNum(id, s, d.slice(4)); }
      if (d.startsWith("vip:")) { if (s.step != "vip") return; s.vip = d.slice(4) == "1"; s.step = "files"; return askFiles(id, s); }
      return;
    }
    if (!m || m.chat.type !== "private" || !m.from || !ADMINS.has(String(m.from.id))) return;
    const id = m.chat.id;
    const text = (m.text || "").trim();
    const s = sess(id);
    if (s.busy) return say(id, "Jarayon ketmoqda, tugashini kuting...");
    if (/^\/start/i.test(text)) { reset(id); return say(id, "Salom admin - manga yuklash uchun havola kiriting (yoki /yuklash, tarjima uchun /tarjima)."); }
    if (/^\/cancel/i.test(text)) { reset(id); return say(id, "Bekor qilindi. Havola kiriting."); }
    if (/^\/yuklash/i.test(text)) {
      wipe(s);
      SS.set(id, Object.assign(fresh(), { step: "pc_dl" }));
      const pcSt = pcOnline() ? "🟢 Online (tayyor)" : "⚪️ Offline (avval kompyuterda pc-worker.js ni yoqing)";
      return say(id, `💻 <b>Kompyuterga to'g'ridan-to'g'ri yuklash rejimi</b>\nHolat: ${pcSt}\n\nIstalgan fayl (limit: 2 GB) yoki Google Drive havolasini tashlang — u to'g'ridan-to'g'ri kompyuteringizdagi <code>yuklanganlar</code> papkasiga saqlanadi.\nChiqish uchun: /cancel`);
    }
    if (/^\/holat/i.test(text)) {
      const w = await tg("getWebhookInfo").catch(() => ({}));
      const pcSt = pcOnline() ? "🟢 Online (faol)" : "⚪️ O'chiq (GitHub Actions / R2 rejimi)";
      return say(id, `Rejim: ${pcSt}\nRAM: ${mb()} MB · Limit: 2 GB · Ishlash: ${Math.round(process.uptime() / 60)} daq · Sessiyalar: ${SS.size}\nWebhook: kutayotgan ${w.pending_update_count || 0}, oxirgi xato: ${esc(w.last_error_message || "yo'q")}`);
    }
    if (m.document || m.photo || m.video || m.audio) return onFile(id, s, m);
    if (!text) return;
    const dids = [...text.matchAll(DRIVE)].map(x => x[1]);
    if (dids.length) {
      if (s.step === "pc_dl") {
        if (!pcOnline()) return say(id, "⚪️ Kompyuter offline! Avval pc-worker.js ni yoqing.");
        return dids.forEach((d, i) => {
          const f = { chat: id, mid: m.message_id + i / 100, did: d, name: `Drive_${d.slice(0, 8)}`, kind: "drive", raw: true };
          say(id, `📥 Drive fayl kompyuterga yuklash navbatiga qo'shildi...`).then(r => { f.pm = r && r.message_id; });
          s.q = s.q.then(() => prep(s, f)).catch(e => note(f, `❌ Xato: ${esc(e.message)}`, true));
        });
      }
      if (s.step != "files") return say(id, s.step == "num" ? "Avval bob raqamini kiriting." : s.step == "vip" ? "Avval bob turini tanlang: «Obuna» yoki «Bepul» (yuqoridagi tugmalar)." : "Avval havola kiriting.");
      return dids.forEach((d, i) => enqueue(id, s, { mid: m.message_id + i / 100, did: d, name: "Drive fayl", kind: "drive", out: null }));
    }
    const mg = await findManga(text);
    if (mg) {
      wipe(s);
      SS.set(id, Object.assign(fresh(), { mg, step: "num" }));
      const f = info(mg);
      return say(id, f.text, [[{ text: "📚 Ko'p bob", callback_data: "multi" }, { text: "➕ " + f.next, callback_data: "num:" + f.next }]]);
    }
    if (/(manga|manhwa|manhua|novella)\/|[?&]s=/i.test(text)) return say(id, "Manga topilmadi. Havolani tekshiring.");
    if (/^\d+([.,]\d+)?$/.test(text)) return setNum(id, s, text);
    return say(id, s.step == "pc_dl" ? "Kompyuterga yuklash uchun fayl yoki Drive havolasini tashlang (chiqish: /cancel)." : s.step == "link" ? "Havola kiriting (yoki /yuklash)." : s.step == "num" ? "Bob raqamini kiriting." : "PDF yoki rasm yuboring.");
  }

  const wAuth = (q, r, n) => {
    if (q.headers["x-worker-key"] !== SECRET) return r.sendStatus(403);
    n();
  };
  app.post("/tg/worker/poll", wAuth, (q, r) => {
    pcSeen = Date.now();
    for (const job of pcJobs.values()) {
      if (job.status === "queued") {
        job.status = "running";
        return r.json({
          job: {
            id: job.id,
            mode: job.mode || "chapter",
            cut: job.cut,
            f: { chat: job.f.chat, mid: job.f.mid, fid: job.f.fid, did: job.f.did, kind: job.f.kind, name: job.f.name, size: job.f.size }
          }
        });
      }
    }
    r.json({ job: null });
  });
  app.post("/tg/worker/ping", wAuth, (q, r) => { pcSeen = Date.now(); r.json({ ok: 1 }); });
  app.post("/tg/worker/progress", wAuth, (q, r) => {
    pcSeen = Date.now();
    const { id, text } = q.body || {};
    const job = pcJobs.get(id);
    if (job && text) note(job.f, text);
    r.json({ ok: 1 });
  });
  app.post("/tg/worker/done", wAuth, (q, r) => {
    pcSeen = Date.now();
    const { id, out, error } = q.body || {};
    const job = pcJobs.get(id);
    if (job) {
      if (error) job.reject(new Error(error));
      else {
        if (out) job.f.out = out;
        job.resolve(true);
      }
    }
    r.json({ ok: 1 });
  });

  app.post("/tg/" + SECRET, (q, r) => {
    if (q.headers["x-telegram-bot-api-secret-token"] !== SECRET) return r.sendStatus(403);
    r.sendStatus(200);
    handle(q.body || {}).catch(e => console.error("bot:", e));
  });
  const base = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL;
  if (!base) {
    console.error("RENDER_EXTERNAL_URL topilmadi: Render env ga PUBLIC_URL (server manzili) yozing");
  } else {
    tg("setWebhook", { url: base.replace(/\/+$/, "") + "/tg/" + SECRET, secret_token: SECRET, allowed_updates: ["message", "callback_query"] })
      .then(() => {
        console.log("Telegram webhook o'rnatildi, adminlar:", ADMINS.size);
        tell(`🔄 Bot ishga tushdi ✓ (Limit: 2 GB · R2 + Actions)`);
      })
      .catch(e => console.error("setWebhook xato:", e.message));
  }
};
