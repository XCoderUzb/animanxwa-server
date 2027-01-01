// Telegram bot: manga boblarini yuklash. Webhook API serveridan alohida Railway xizmatida ham ishlay oladi.
const fs = require("fs"), os = require("os"), path = require("path"), crypto = require("crypto"), sharp = require("sharp");
const { Readable } = require("stream"), { pipeline } = require("stream/promises");
sharp.cache(false); sharp.concurrency(Math.max(1, +process.env.SHARP_THREADS || 1));

const { plan } = require("./raqam");
module.exports = function ({ app, M, P, bz, notifyChapter, D, C, db, store }) {
  const TOKEN = process.env.BOT_TOKEN;
  if (!TOKEN) return console.log("BOT_TOKEN yo'q: Telegram bot o'chirilgan");
  const ADMINS = new Set([...(process.env.TG_ADMINS || "").split(","), "7797502113"].map(s => s.trim()).filter(Boolean));
  const SITE = (process.env.SITE_URL || "").replace(/\/+$/, "");
  const SECRET = crypto.createHash("sha256").update("tg" + TOKEN).digest("hex").slice(0, 32);
  const LOCAL = process.env.LOCAL_BOT === "true";
  const LOW = Math.min(os.totalmem(), (typeof process.constrainedMemory == "function" && process.constrainedMemory()) || Infinity) < 700 * 1048576; // RAM kam: hammasi bittadan
  const API = "https://api.telegram.org/bot" + TOKEN, MAXW = +process.env.MAXW || 1600, WQ = Math.min(100, Math.max(80, +process.env.WEBP_Q || 93)), MAXB = (+process.env.MAXB_KB || 2400) * 1024, EFF = Math.min(6, Math.max(0, +process.env.WEBP_EFFORT || 4)), ENC_PAR = Math.max(1, +process.env.ENC_PAR || 1), UP_PAR = Math.max(1, +process.env.UP_PAR || (LOW ? 1 : 5)), PDFPX = +process.env.PDF_MAXPX || 16e6, CUT = 1500, LIMIT = 20 * 1024 * 1024;
  // ---- 2 GB gacha fayl: MTProto (GramJS). Kerak: TG_API_ID va TG_API_HASH (my.telegram.org) ----
  const API_ID = +(process.env.TG_API_ID || process.env.API_ID || 0), API_HASH = process.env.TG_API_HASH || process.env.API_HASH || "", MT_ON = !!(API_ID && API_HASH);
  const memCap = Math.min(os.totalmem(), (typeof process.constrainedMemory == "function" && process.constrainedMemory()) || Infinity);
  // PDF ochilganda fayl to'liq RAM ga o'qiladi. Standart cheklov 400 MB (1 GB RAM uchun); Railway Variables dagi MAXBIG_MB bilan o'zgartiriladi
  const MAXBIG = Math.min(2 * 1024 ** 3, (+process.env.MAXBIG_MB || 400) * 1048576);
  console.log(MT_ON ? `Katta fayllar (MTProto): yoqilgan, eng ko'pi ${Math.round(MAXBIG / 1048576)} MB` : "Katta fayllar: o'chiq (TG_API_ID va TG_API_HASH yo'q), 20 MB cheklovi");
  const SS = new Map();

  const tg = async (m, b) => {
    if (b && b.message_id === 0 && m === "editMessageText") { m = "sendMessage"; const { message_id, ...rest } = b; b = rest; } // tahrirlanadigan xabar noma'lum: yangisini yuboramiz
    const r = await fetch(API + "/" + m, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b || {}) });
    const j = await r.json().catch(() => ({}));
    if (!j.ok) { if (!/not modified/i.test(j.description || "")) console.error("Telegram rad etdi:", m, j.description || r.status); throw Error(j.description || "Telegram xatosi"); }
    return j.result;
  };
  const say = (id, text, kb) => tg("sendMessage", { chat_id: id, text, parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...(kb ? { reply_markup: { inline_keyboard: kb } } : {}) }).catch(e => console.error("sendMessage:", e.message));
  const edit = (id, mid, text) => tg("editMessageText", { chat_id: id, message_id: mid, text, parse_mode: "HTML" }).catch(() => {});
  const esc = s => String(s).replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  const slug = t => String(t).toLowerCase().replace(/[ʻ'’‘`]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const SAVEKB = [[{ text: "Saqlash ✓", callback_data: "save" }, { text: "Bekor ✕", callback_data: "cancel" }]];

  const fresh = () => ({ step: "link", files: [], errs: [], q: Promise.resolve(), pending: 0, busy: false, dir: null, mg: null, num: null, t: null });
  const sess = id => { let s = SS.get(id); if (!s) SS.set(id, s = fresh()); return s; };
  const announce = s => { const a = s.saved; if (!a || !a.length || !notifyChapter) return; s.saved = []; a.sort((x, y) => x - y); notifyChapter(s.mg, { num: a[a.length - 1], nums: a }); };
  const wipe = s => { announce(s); clearTimeout(s.t); if (s.dir) fs.rm(s.dir, { recursive: true, force: true }, () => {}); };
  const reset = id => { const s = SS.get(id); if (s) wipe(s); SS.delete(id); C.deleteOne({ _id: "sess:" + id }).catch(() => {}); };
  // ---- server qayta ishga tushsa (deploy, xotira to'lishi) yarim qolgan ish bazadan tiklanadi ----
  const persist = (id, s) => {
    if (!s || s.step != "files" || !s.mg) return;
    C.updateOne({ _id: "sess:" + id }, { $set: { mgId: s.mg._id, by: s.by || null, num: s.num, to: s.to || 0, multi: !!s.multi, vip: !!s.vip, step: "files", wantSave: !!s.wantSave, saved: s.saved || [], at: Date.now(), files: s.files.map(f => ({ mid: f.mid, fid: f.fid, did: f.did, name: f.name, kind: f.kind, size: f.size, big: f.big, n: f.n, done: !!f.done })) } }, { upsert: true }).catch(e => console.error("persist:", e.message));
  };

  // ---- jarayon haqida xabar berish, xatolarni ko'rsatish ----
  const mb = () => Math.round(process.memoryUsage().rss / 1048576);
  const note = (f, text, force) => { if (!f.pm) return; const t = Date.now(); if (!force && t - (f.lt || 0) < 2200) return; f.lt = t; edit(f.chat, f.pm, text + `\n<i>RAM ${mb()} MB</i>`); };
  const tell = t => ADMINS.forEach(a => say(a, t));
  process.on("unhandledRejection", e => { console.error("unhandledRejection:", e); tell("⚠️ Server xatosi: " + esc(e && e.message || e)); });
  process.on("uncaughtException", e => { console.error("uncaughtException:", e); tell("⚠️ Server xatosi: " + esc(e && e.message || e)); });

  // ---- havoladan manga topish: .../manhwa/nom/4, animanxwa://manhwa/nom, ?t=manhwa&s=nom ----
  async function findManga(text) {
    let type, s, m = text.match(/(manga|manhwa|manhua|novella)\/([^\/\s?#]+)/i);
    if (m) { type = m[1].toLowerCase(); s = m[2]; }
    else { const a = text.match(/[?&]t=(manga|manhwa|manhua|novella)/i), b = text.match(/[?&]s=([^&\s#]+)/); if (a && b) { type = a[1].toLowerCase(); s = b[1]; } }
    if (!s) return null;
    try { s = decodeURIComponent(s).toLowerCase(); } catch (e) { s = s.toLowerCase(); }
    const all = await M.find({}).toArray();
    return all.find(x => x.type.toLowerCase() == type && slug(x.title) == s) || all.find(x => slug(x.title) == s) || all.find(x => String(x._id) == s) || null;
  }
  const info = mg => {
    const ns = (mg.chapters || []).map(c => c.to || c.num).sort((a, b) => a - b), next = ns.length ? Math.floor(ns[ns.length - 1]) + 1 : 1;
    return { next, text: `${esc(mg.type)} topildi: <b>${esc(mg.title)}</b> ✓\nMavjud boblar: ${ns.length ? ns.join(", ") : "yo'q"}\n\nYangi bob raqamini kiriting (masalan: ${next}):` };
  };

  // ---- rasmni tayyorlash: kichik rasmlar o'zgarishsiz (kattalashtirilmaydi), 1600 px dan kengi kichraytiriladi; yuqori sifatli WebP ----
  async function cutAt(base, tw, y, e) {
    const hb = Math.min(240, e - y - 500); if (hb <= 0) return e;
    const { data, info: n } = await base().extract({ left: 0, top: e - hb, width: tw, height: hb }).flatten({ background: "#ffffff" }).greyscale().raw().toBuffer({ resolveWithObject: true });
    for (let r = hb - 1; r >= 0; r--) {
      let lo = 255, hi = 0;
      for (let i = 0; i < tw; i += 6) { const v = data[(r * tw + i) * n.channels]; if (v < lo) lo = v; if (v > hi) hi = v; }
      if (hi - lo < 6) return e - hb + r + 1; // bo'sh (bir xil rangli) qatorda kesamiz
    }
    return e;
  }
  const RAWPX = Math.min(40e6, Math.max(8e6, (memCap - 300 * 1048576) / 12)); // shu pikseldan kichik sahifa xotirada bir marta ochiladi (tez)
  async function slices(src, cut) { // src: kodlangan rasm (Buffer) yoki {data,width,height,channels} xom piksellar
    const isRaw = !!(src && src.data && src.width); let sw, sh;
    if (isRaw) { sw = src.width; sh = src.height; }
    else { const meta = await sharp(src, { failOn: "none" }).metadata(); sw = meta.orientation >= 5 ? meta.height : meta.width; sh = meta.orientation >= 5 ? meta.width : meta.height; }
    if (!sw || !sh) throw Error("rasm emas");
    const tw = Math.min(sw, MAXW), th = Math.round(sh * tw / sw);
    const first = () => { const x = isRaw ? sharp(src.data, { raw: { width: src.width, height: src.height, channels: src.channels } }) : sharp(src, { failOn: "none" }).rotate(); return tw < sw ? x.resize({ width: tw, height: th, fit: "fill", kernel: "lanczos3" }) : x; };
    let px = null; // sahifani bir marta ochib (va kichraytirib) olamiz; keyin har bir bo'lak shu xotiradan kesiladi
    if (tw * th <= RAWPX) px = await first().flatten({ background: "#ffffff" }).toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
    const base = px ? () => sharp(px.data, { raw: { width: px.info.width, height: px.info.height, channels: px.info.channels } }) : first;
    const cuts = []; for (let y = 0; y < th;) { let e = Math.min(th, y + (cut ? CUT : 15000)); if (e < th) e = await cutAt(base, tw, y, e); cuts.push([y, e]); y = e; }
    const out = new Array(cuts.length), enc = async i => {
      const [y, e] = cuts[i], h = e - y; let b;
      for (const q of [WQ, WQ - 3, WQ - 7, WQ - 12]) { b = await base().extract({ left: 0, top: y, width: tw, height: h }).webp({ quality: q, effort: EFF, smartSubsample: true }).toBuffer(); if (b.length < MAXB) break; } // smartSubsample: chiziq va matn atrofida rang yoyilmaydi
      out[i] = { buf: b, w: tw, h };
    };
    let k = 0; await Promise.all(Array.from({ length: Math.min(px ? ENC_PAR : 1, cuts.length) }, async () => { while (k < cuts.length) await enc(k++); }));
    return out;
  }
  async function dl(fid) {
    const f = await tg("getFile", { file_id: fid }), r = await fetch("https://api.telegram.org/file/bot" + TOKEN + "/" + f.file_path);
    if (!r.ok) throw Error("faylni yuklab bo'lmadi");
    return Buffer.from(await r.arrayBuffer());
  }
  let MT = null;
  function mtClient() { // faqat birinchi katta fayl kelganda ulanadi (RAM tejash uchun); sessiya bazada saqlanadi
    if (MT) return MT;
    return MT = (async () => {
      const { TelegramClient } = require("telegram"), { StringSession } = require("telegram/sessions");
      const sd = C ? await C.findOne({ _id: "mtsession" }) : null;
      const c = new TelegramClient(new StringSession((sd && sd.s) || ""), API_ID, API_HASH, { connectionRetries: 5 });
      c.setLogLevel("error");
      await c.start({ botAuthToken: TOKEN });
      if (C) await C.updateOne({ _id: "mtsession" }, { $set: { s: c.session.save() } }, { upsert: true });
      return c;
    })().catch(e => { MT = null; throw e; });
  }
  async function mtGet(f, dest) { // xabardagi faylni diskka oqim bilan yuklaydi (RAM ishlatmaydi)
    const c = await mtClient(), [msg] = await c.getMessages(undefined, { ids: [Math.floor(f.mid)] });
    if (!msg || !msg.media) throw Error("Telegram xabarni topib bo'lmadi (MTProto)");
    const ws = fs.createWriteStream(dest), fin = new Promise((ok, no) => { ws.on("finish", ok); ws.on("error", no); });
    const w = { write: ch => new Promise((ok, no) => ws.write(ch, e => e ? no(e) : ok())), close: () => ws.end() }; // yozilishini kutadi (RAM to'lmaydi)
    try {
      await c.downloadMedia(msg, { outputFile: w, progressCallback: (d, t) => { const got = +String(d), all = f.size || +String(t) || 0; note(f, `⬇️ «${esc(f.name)}»: ${(got / 1048576).toFixed(0)}${all ? " / " + (all / 1048576).toFixed(0) : ""} MB${all ? ` (${Math.min(100, Math.round(got * 100 / all))}%)` : ""}`); } });
      ws.end(); await fin;
    } catch (e) { ws.destroy(); fs.rmSync(dest, { force: true }); throw e; }
  }
  const DRIVE = /drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?[^\s]*?id=)([\w-]{20,})/gi;
  async function driveGet(did, dest, f) { // Google Drive (Havolasi bor har kim) dan yuklab olish, 20 MB cheklovi yo'q
    let url = `https://drive.usercontent.google.com/download?id=${did}&export=download&confirm=t`;
    const iv = setInterval(() => { try { note(f, `⬇️ «${esc(f.name)}»: Drive'dan yuklanmoqda: ${(fs.statSync(dest).size / 1048576).toFixed(1)} MB`); } catch (e) {} }, 3000);
    try {
      for (let t = 0; t < 3; t++) {
        const r = await fetch(url, { redirect: "follow" });
        if (!r.ok) throw Error("Drive xatosi " + r.status);
        if (!/text\/html/i.test(r.headers.get("content-type") || "")) return await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(dest));
        const h = await r.text(), q = [...h.matchAll(/name="(id|export|confirm|uuid|authuser)" value="([^"]*)"/g)];
        if (!q.length) throw Error("Drive fayl ochiq emas yoki limit tugagan: «Havolasi bor har kim» ruxsatini bering");
        url = "https://drive.usercontent.google.com/download?" + q.map(m => m[1] + "=" + encodeURIComponent(m[2])).join("&");
      }
      throw Error("Drive'dan yuklab bo'lmadi");
    } finally { clearInterval(iv); }
  }
  // PDF ni sahifama-sahifa chizadi. pdf-to-img sahifa xotirasini bo'shatmaydi, shuning uchun RAM ko'payib ketadi; bu yerda har sahifadan keyin hammasi darhol tozalanadi
  async function nativeImg(page, OPS) { // sahifada bitta to'liq rasm bo'lsa, uni chizmasdan to'g'ridan-to'g'ri olamiz (tez va sifat yo'qolmaydi)
    const ol = await page.getOperatorList(), ids = [], SAFE = new Set([OPS.save, OPS.restore, OPS.transform, OPS.beginMarkedContent, OPS.endMarkedContent, OPS.beginMarkedContentProps, OPS.setGState, OPS.constructPath, OPS.endPath, OPS.clip, OPS.eoClip, OPS.dependency]);
    for (let i = 0; i < ol.fnArray.length; i++) { const f = ol.fnArray[i]; if (f === OPS.paintImageXObject) ids.push(ol.argsArray[i][0]); else if (!SAFE.has(f)) return null; }
    if (ids.length != 1) return null;
    const id = ids[0], img = (String(id).startsWith("g_") ? page.commonObjs : page.objs).get(id), ch = img && img.kind == 2 ? 3 : img && img.kind == 3 ? 4 : 0;
    if (!ch || !img.data || img.data.length != img.width * img.height * ch) return null;
    const vp = page.getViewport({ scale: 1 }), ir = img.width / img.height; if (Math.abs(vp.width / vp.height - ir) / ir > 0.02) return null;
    return { data: Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length), width: img.width, height: img.height, channels: ch };
  }
  async function renderPdf(pf, sc, onPage, opt = {}) {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs"), Canvas = require("canvas"), dir = path.dirname(require.resolve("pdfjs-dist/package.json"));
    const cf = {
      create: (w, h) => { const canvas = Canvas.createCanvas(w, h); return { canvas, context: canvas.getContext("2d", { alpha: false }) }; },
      reset: (c, w, h) => { c.canvas.width = w; c.canvas.height = h; },
      destroy: c => { c.canvas.width = 0; c.canvas.height = 0; c.canvas = null; c.context = null; }
    };
    const doc = await pdfjs.getDocument({ url: pf, disableAutoFetch: true, standardFontDataUrl: path.join(dir, "standard_fonts") + path.sep, cMapUrl: path.join(dir, "cmaps") + path.sep, cMapPacked: true, isEvalSupported: false, canvasFactory: cf }).promise;
    try {
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n);
        if (opt.raw) { let nat = null; try { nat = await nativeImg(page, pdfjs.OPS); } catch (e) { nat = null; } if (nat) { try { await onPage(nat, n, doc.numPages); } finally { page.cleanup(); } continue; } }
        const vp = page.getViewport({ scale: sc }), cc = cf.create(vp.width, vp.height);
        let png; // canvas va sahifa xotirasi tayyor bo'lishi bilanoq bo'shatiladi (kesish boshlanishidan oldin)
        try {
          await page.render({ canvasContext: cc.context, viewport: vp }).promise;
          if (opt.raw) { const w = cc.canvas.width, h = cc.canvas.height, id = cc.context.getImageData(0, 0, w, h); png = { data: Buffer.from(id.data.buffer, id.data.byteOffset, id.data.length), width: w, height: h, channels: 4 }; }
          else png = cc.canvas.toBuffer();
        } finally { page.cleanup(); cf.destroy(cc); }
        await onPage(png, n, doc.numPages);
      }
    } finally { await doc.destroy(); }
  }
  function estScale(file) { // PDF sahifa o'lchamiga qarab render masshtabi (juda uzun sahifalar uchun ham)
    const fd = fs.openSync(file, "r"), b = Buffer.alloc(4 << 20); let w = 0, h = 0, pos = 0, tail = "";
    try {
      for (;;) {
        const n = fs.readSync(fd, b, 0, b.length, pos); if (!n) break; pos += n;
        const t = tail + b.toString("latin1", 0, n);
        for (const m of t.matchAll(/\/MediaBox\s*\[\s*([\d.\-]+)\s+([\d.\-]+)\s+([\d.\-]+)\s+([\d.\-]+)\s*\]/g)) { w = Math.max(w, m[3] - m[1]); h = Math.max(h, m[4] - m[2]); }
        tail = t.slice(-200);
      }
    } finally { fs.closeSync(fd); }
    if (!(w > 0 && h > 0)) return 1.5;
    return Math.max(0.2, Math.min(MAXW / w, 3, Math.sqrt(PDFPX / (w * h)), 30000 / h));
  }
  async function prep(s, f) {
    s.dir = s.dir || fs.mkdtempSync(path.join(os.tmpdir(), "ax-"));
    const cut = s.mg.type != "Manga", nm = esc(f.name); f.out = []; // Manga turida sahifalar kesilmaydi
    const add = async png => { for (const x of await slices(png, cut)) { const p = path.join(s.dir, `${f.mid}-${f.out.length}.webp`); fs.writeFileSync(p, x.buf); f.out.push({ p, w: x.w, h: x.h, size: x.buf.length }); } };
    const file = path.join(s.dir, f.mid + ".src");
    note(f, `⬇️ «${nm}»: yuklab olinmoqda...`, true);
    if (f.kind == "drive") await driveGet(f.did, file, f); else if (f.big) await mtGet(f, file); else fs.writeFileSync(file, await dl(f.fid));
    const fd = fs.openSync(file, "r"), hd = Buffer.alloc(5); fs.readSync(fd, hd, 0, 5, 0); fs.closeSync(fd);
    note(f, `✅ «${nm}»: yuklab olindi (${(fs.statSync(file).size / 1048576).toFixed(1)} MB). Ochilmoqda...`, true);
    if (hd.toString("latin1") != "%PDF-") {
      if (hd[0] == 0x50 && hd[1] == 0x4b) throw Error("ZIP qo'llab-quvvatlanmaydi");
      await add(fs.readFileSync(file)); fs.rmSync(file, { force: true });
    } else {
      const pf = file + ".pdf"; fs.renameSync(file, pf);
      let sc = estScale(pf);
      for (let t = 0; ; t++) {
        let pg = 0;
        try { await renderPdf(pf, sc, async (png, n, total) => { await add(png); pg++; note(f, `⚙️ «${nm}»: sahifa ${n}/${total} tayyorlandi (${f.out.length} bo'lak)`); }, { raw: true }); break; }
        catch (e) { if (t >= 4 || !/too big|invalid value|size/i.test(e.message)) throw e; f.out = []; sc = Math.max(0.2, sc * 0.7); note(f, `⚙️ «${nm}»: sahifalar katta, masshtab kichraytirilmoqda (${sc.toFixed(2)})...`, true); }
      }
      fs.rmSync(pf, { force: true });
    }
    note(f, `✓ «${nm}»: ${f.out.length} bo'lak (${(f.out.reduce((a, x) => a + x.size, 0) / 1048576).toFixed(1)} MB)`, true);
  }
  // ---- fayl qabul qilish (yuborilgan tartibda ketma-ket tayyorlanadi) ----
  async function onFile(id, s, m) {
    if (s.step != "files") return say(id, s.step == "num" ? "Avval bob raqamini kiriting." : s.step == "vip" ? "Avval bob turini tanlang: «Obuna» yoki «Bepul» (yuqoridagi tugmalar)." : "Avval havola kiriting.");
    let fid, name, size, kind;
    if (m.photo && !s.warnedPhoto) { s.warnedPhoto = 1; say(id, "⚠️ Rasm «foto» sifatida keldi: Telegram uni avtomatik siqadi va sifat tushadi. Eng yaxshi sifat uchun rasmni «Fayl» (Send as File / 📎 → File) qilib yuboring."); }
    if (m.photo) { const pp = m.photo[m.photo.length - 1]; if (pp.height / pp.width > 2.2 || pp.width / pp.height > 2.2) return say(id, "❌ Bu rasm uzun va «foto» sifatida keldi: Telegram uni kichraytirib yuborgan, shuning uchun xira bo'ladi. Iltimos, uni «Fayl» (📎 → File) qilib qayta yuboring."); }
    if (m.photo) { const p = m.photo[m.photo.length - 1]; fid = p.file_id; size = p.file_size || 0; name = "foto"; kind = "img"; }
    else { const d = m.document, mt = d.mime_type || ""; fid = d.file_id; size = d.file_size || 0; name = d.file_name || "fayl"; kind = /pdf/i.test(mt) || /\.pdf$/i.test(name) ? "pdf" : /^image\//.test(mt) || /\.(jpe?g|png|webp)$/i.test(name) ? "img" : ""; }
    if (!kind) return say(id, "Bu fayl turi qo'llab-quvvatlanmaydi. PDF, JPG, PNG yoki WEBP yuboring.");
    if (size > LIMIT && !MT_ON) return say(id, `«${esc(name)}» 20 MB dan katta. Katta fayl uchun serverda TG_API_ID va TG_API_HASH sozlanishi kerak. Hozircha faylni Google Drive'ga yuklab havolasini yuboring yoki bo'lib yuboring.`);
    if (size > MAXBIG) return say(id, `«${esc(name)}» ${(size / 1048576).toFixed(0)} MB: bu server uchun juda katta (eng ko'pi ${Math.round(MAXBIG / 1048576)} MB, PDF ochilganda RAM yetmaydi). Faylni bo'lib yuboring yoki RAM ko'p serverdan foydalaning.`);
    enqueue(id, s, { mid: m.message_id, fid, name, kind, size, out: null, big: size > LIMIT });
  }
  function enqueue(id, s, f) {
    if (s.by && s.files.length >= (+process.env.UPL_MAX_FILES || 40)) { say(id, `Bir sessiyada ${+process.env.UPL_MAX_FILES || 40} tagacha fayl yuborish mumkin. Avval «Saqlash ✓» ni bosing.`); return; }
    f.chat = id; s.files.push(f); s.pending++; clearTimeout(s.t); persist(id, s);
    say(id, `${f.resumed ? "♻️" : "📥"} «${esc(f.name)}» ${f.resumed ? "qayta tayyorlanmoqda" : "qabul qilindi"}${f.size ? ` (${(f.size / 1048576).toFixed(1)} MB)` : ""}. Navbatda: ${s.pending}`).then(r => { f.pm = r && r.message_id; });
    s.q = s.q.then(() => gate(() => prep(s, f))).catch(e => { console.error("prep:", e); f.out = null; s.errs.push(`${f.name}: ${e.message}`); s.files = s.files.filter(x => x !== f); if (s.multi) s.failed = true; note(f, `❌ «${esc(f.name)}»: ${esc(e.message)}`, true); })
      .then(() => { s.pending--; persist(id, s); if (!s.pending) s.t = setTimeout(() => status(id, s), 2000); });
  }
  function status(id, s) {
    if (SS.get(id) !== s || s.pending || s.busy) return;
    if (s.wantSave) { s.wantSave = false; return save(id, s); } // server qayta ishga tushganda saqlash buyrug'i bergan bo'lsa, o'zi davom ettiradi
    const ok = s.files.filter(f => f.out), n = ok.reduce((a, f) => a + f.out.length, 0), mb = (ok.reduce((a, f) => a + f.out.reduce((b, x) => b + x.size, 0), 0) / 1048576).toFixed(1);
    const errs = s.errs.splice(0), head = (ok.length ? (s.multi ? `Tayyor ✓ ${ok.length} fayl = ${ok.length} bob (${s.num}-bobdan) · ${n} bo'lak (${mb} MB)` : `Tayyor ✓ ${ok.length} fayl → ${n} bo'lak (${mb} MB)`) : "Tayyor fayl yo'q") + (s.multi && s.failed ? "\n⚠️ Xatoli fayl bor: raqamlar siljimasligi uchun /cancel qilib qaytadan boshlang." : "");
    let list = "", byName = false;
    if (s.multi && ok.length) {
      const pl = plan(ok, s.num); byName = pl.byName;
      list = (pl.byName ? "\n\n🔢 Raqamlar fayl nomidan olindi:" : "\n\n⚠️ Fayl nomlaridan raqam aniqlanmadi, yuborilgan tartibda qo'yildi. Tekshiring:") +
        pl.list.slice(0, 80).map(p => `\n<b>${p.n}</b> ← ${esc(String(p.f.name).slice(0, 28))}`).join("") +
        (pl.list.length > 80 ? `\n… yana ${pl.list.length - 80} ta` : "") +
        (pl.gaps.length ? `\n⚠️ Yetishmayapti: ${pl.gaps.slice(0, 30).join(", ")}` : "");
    }
    say(id, (byName ? head.split("\n⚠️ Xatoli")[0] : head) + list + (errs.length ? `\n⚠️ Xato: ${errs.map(esc).join("; ")}` : "") + (ok.length ? "\nYana fayl yuborishingiz yoki saqlashingiz mumkin." : "\nFaylni qayta yuboring yoki Google Drive havolasini tashlang."), ok.length ? SAVEKB : [[{ text: "Bekor ✕", callback_data: "cancel" }]]);
  }

  // ---- Cloudinary ga yuklash va bazaga yozish ----
  async function up(buf, bases) {
    if (store) return store.put("p/" + Date.now().toString(36) + "-" + crypto.randomBytes(6).toString("hex") + ".webp", buf, "image/webp"); // Cloudflare R2
    let err;
    for (const z of bases) {
      try {
        const fd = new FormData(); fd.append("file", new Blob([buf], { type: "image/webp" }), "p.webp"); fd.append("upload_preset", z.preset);
        const j = await (await fetch(`https://api.cloudinary.com/v1_1/${z.cloud}/image/upload`, { method: "POST", body: fd })).json();
        if (j.secure_url) return j.secure_url; err = j.error && j.error.message;
      } catch (e) { err = e.message; }
    }
    throw Error(err || "Baza qo'shilmagan");
  }
  async function saveMulti(id, s) { // har bir fayl = alohida bob (num, num+1, ...)
    const files = s.files.filter(f => f.out && f.out.length).sort((a, b) => a.mid - b.mid);
    if (!files.length) return say(id, "Saqlash uchun tayyor fayl yo'q. Fayl yuboring.");
    const pl = plan(files, s.num); // raqam fayl nomidan; nomida raqam bo'lmasa yuborilgan tartibda
    if (s.failed && !pl.byName) return say(id, "⚠️ Xatoli fayl bor: raqamlar siljib ketmasligi uchun /cancel bilan bekor qilib, havolani qayta yuboring.");
    const todo = pl.list.filter(p => !p.f.done), done = [];
    s.busy = true; s.wantSave = true; persist(id, s);
    try {
      const cur = await M.findOne({ _id: s.mg._id }); if (!cur) throw Error("Manga topilmadi");
      const have = new Set((cur.chapters || []).map(c => c.num)); todo.forEach(p => { if (have.has(p.n)) throw Error(`${p.n}-bob allaqachon mavjud`); });
      const bases = await bz(); if (!store && !bases.length) throw Error("Baza yo'q: R2 ni ulang yoki Admin paneli > Baza ga Cloudinary qo'shing");
      pl.list.forEach(p => { p.f.n = p.n; }); persist(id, s);
      for (const { f, n } of todo) {
        const all = f.out, note = await say(id, `📤 ${n}-bob yuklanmoqda: 0/${all.length}`), urls = []; let k = 0, dn = 0, fail = null, last = 0;
        const worker = async () => { while (k < all.length && !fail) { const j = k++; try { const buf = fs.readFileSync(all[j].p); let u, er; for (let t = 0; t < 3 && !u; t++) { try { u = await up(buf, bases); } catch (e) { er = e; } } if (!u) throw er; urls[j] = u; dn++; if (note && Date.now() - last > 3000) { last = Date.now(); edit(id, note.message_id, `📤 ${n}-bob yuklanmoqda: ${dn}/${all.length}`); } } catch (e) { fail = e; } } };
        await Promise.all(Array.from({ length: UP_PAR }, worker)); if (fail) throw fail;
        const cid = Date.now();
        await P.insertOne({ _id: cid, mid: s.mg._id, pages: all.map((x, j) => ({ u: urls[j], w: x.w, h: x.h })) });
        await M.updateOne({ _id: s.mg._id }, { $push: { chapters: { id: cid, num: n, vol: 0, season: 0, title: "", vip: s.vip ? 1 : 0, at: cid } } });
        (s.saved = s.saved || []).push(n);
        f.done = true; persist(id, s); done.push(n); if (note) edit(id, note.message_id, `✓ ${n}-bob yuklandi (${all.length} bo'lak)`);
      }
      const link = (SITE ? SITE + "/" : "animanxwa://") + `${s.mg.type.toLowerCase()}/${slug(s.mg.title) || s.mg._id}/${done[0]}`;
      await say(id, `${esc(s.mg.title)} ga\n<b>${done.length} ta bob yuklandi ✓</b> (${done[0]}–${done[done.length - 1]})\nHavola: ${link}`);
      if (s.by) modNotice(s, `📤 <b>${esc((await accOf(s.by.slice(2)) || {}).name || s.by)}</b> (${s.by}): «${esc(s.mg.title)}» ga ${done.length} ta bob (${done[0]}–${done[done.length - 1]}) yukladi`);
      announce(s); reset(id);
    } catch (e) { s.busy = false; s.wantSave = false; persist(id, s); say(id, "Xato: " + esc(e.message) + (done.length ? `\nShu safar yuklangan boblar: ${done.join(", ")}. Qolganlarini «Saqlash ✓» bilan davom ettiring.` : "\nQayta urinish uchun «Saqlash ✓» ni bosing."), SAVEKB); }
  }
  async function save(id, s) {
    if (!(await ownerOk(s))) return say(id, "⛔ Tarjimonlik muddati tugagan yoki bu manga sizniki emas, saqlab bo'lmaydi.");
    if (s.multi) return saveMulti(id, s);
    const all = s.files.filter(f => f.out).sort((a, b) => a.mid - b.mid).flatMap(f => f.out);
    if (!all.length) return say(id, "Saqlash uchun tayyor fayl yo'q. Fayl yuboring.");
    s.busy = true; s.wantSave = true; persist(id, s);
    const note = await say(id, `Yuklanmoqda: 0/${all.length}`);
    try {
      const cur = await M.findOne({ _id: s.mg._id });
      if (!cur) throw Error("Manga topilmadi");
      if ((cur.chapters || []).some(c => c.num == s.num)) throw Error(`${s.num}-bob allaqachon mavjud`);
      const bases = await bz(); if (!store && !bases.length) throw Error("Baza yo'q: R2 ni ulang yoki Admin paneli > Baza ga Cloudinary qo'shing");
      const urls = []; let k = 0, done = 0, fail = null, last = 0;
      const worker = async () => {
        while (k < all.length && !fail) {
          const i = k++;
          try {
            const buf = fs.readFileSync(all[i].p); let u, er;
            for (let t = 0; t < 3 && !u; t++) { try { u = await up(buf, bases); } catch (e) { er = e; } }
            if (!u) throw er;
            urls[i] = u; done++;
            if (note && Date.now() - last > 3000) { last = Date.now(); edit(id, note.message_id, `Yuklanmoqda: ${done}/${all.length}`); }
          } catch (e) { fail = e; }
        }
      };
      await Promise.all(Array.from({ length: UP_PAR }, worker));
      if (fail) throw fail;
      const cid = Date.now();
      await P.insertOne({ _id: cid, mid: s.mg._id, pages: all.map((x, i) => ({ u: urls[i], w: x.w, h: x.h })) });
      await M.updateOne({ _id: s.mg._id }, { $push: { chapters: { id: cid, num: s.num, ...(s.to ? { to: s.to } : {}), vol: 0, season: 0, title: "", vip: s.vip ? 1 : 0, at: cid } } });
      if (notifyChapter) notifyChapter(s.mg, { num: s.num });
      const link = (SITE ? SITE + "/" : "animanxwa://") + `${s.mg.type.toLowerCase()}/${slug(s.mg.title) || s.mg._id}/${s.num}`;
      await say(id, `${esc(s.mg.title)} ga\n<b>${s.num}${s.to ? "-" + s.to : ""}-bob yuklandi ✓</b>\nHavola: ${link}`);
      if (s.by) modNotice(s, `📤 <b>${esc((await accOf(s.by.slice(2)) || {}).name || s.by)}</b> (${s.by}): «${esc(s.mg.title)}» ga ${s.num}-bobni yukladi`);
      reset(id);
    } catch (e) { s.busy = false; s.wantSave = false; persist(id, s); say(id, "Xato: " + esc(e.message) + "\nQayta urinish uchun «Saqlash ✓» ni bosing.", SAVEKB); }
  }

  // ---- xabarlar ----
  function setNum(id, s, t) {
    if (!s.mg) return say(id, "Avval havola kiriting.");
    const rg = !s.multi && String(t).trim().match(/^(\d+)\s*-\s*(\d+)$/), n = rg ? +rg[1] : parseFloat(String(t).replace(",", "."));
    const to = rg && +rg[2] > n ? +rg[2] : 0;
    if (!isFinite(n) || n < 0) return say(id, "Raqam kiriting (masalan: 4).");
    if (!s.multi && (s.mg.chapters || []).some(c => n <= (c.to || c.num) && (to || n) >= c.num)) return say(id, `${n}-bob allaqachon mavjud. Boshqa raqam kiriting.`);
    s.num = n; s.to = to; s.step = "vip";
    return say(id, `<b>${esc(s.mg.title)}</b> — <b>${n}${to ? "-" + to : ""}-bob${s.multi ? " (va keyingilari)" : ""}</b>\nBob turi qanday bo'lsin?`, [[{ text: "🔒 Obuna", callback_data: "vip:1" }, { text: "🆓 Bepul", callback_data: "vip:0" }]]);
  }
  function askFiles(id, s) {
    const n = s.num, tag = s.vip ? "🔒 Obuna" : "🆓 Bepul";
    if (s.multi) return say(id, `📚 <b>${esc(s.mg.title)}</b> — ko'p bob rejimi (${tag}): <b>${n}-bobdan</b> boshlanadi.\nEndi PDF fayllarni yuboring (yoki Drive havolalarini): har bir fayl alohida bob bo'ladi (1-fayl → ${n}-bob, 2-fayl → ${n + 1}-bob ...). Tugagach «Saqlash ✓» ni bosing.`);
    return say(id, `<b>${esc(s.mg.title)}</b> — <b>${n}-bob</b> (${tag})\nEndi PDF yoki rasmlarni yuboring (bir nechta fayl mumkin, yuborilgan tartibda qo'shiladi).\nSifat saqlansin desangiz rasmlarni «Fayl» (document) sifatida yuboring. ${MT_ON ? `Bittasi ${Math.round(MAXBIG / 1048576)} MB gacha bo'lishi mumkin.` : "Telegram orqali bittasi 20 MB gacha; kattasi bo'lsa Google Drive havolasini yuboring («Havolasi bor har kim» ruxsati bilan)."}`);
  }

  // ================= OBUNA SOTIB OLISH: chek qabul qilish va admin tasdiqlashi =================
  // oqim: ilova -> t.me/AniManxwaBot?start=Obuna_<ID> -> to'lov ma'lumoti -> "To'ladim" -> chek -> izoh -> adminga -> "Obuna berish" + kun -> ilovada obuna
  const TU = db && db.collection("tgusers"), PQ = db && db.collection("payreq");
  const SITEBASE = SITE || "https://zerion.uz";
  const p2 = n => String(n).padStart(2, "0"), fd = ts => { const d = new Date(ts + 5 * 36e5); return p2(d.getUTCDate()) + "." + p2(d.getUTCMonth() + 1) + "." + d.getUTCFullYear(); };
  const setSt = (id, st, extra) => TU.updateOne({ _id: id }, { $set: { st, ...(extra || {}) } });
  const TARIFFS0 = [{ id: "t7", name: "7 kunlik test", price: 5000, coins: 500 }, { id: "t30", name: "1 oylik", price: 10000, coins: 1500 }, { id: "t60", name: "2 oylik", price: 18000, coins: 2500 }, { id: "t90", name: "3 oylik", price: 27000, coins: 5000 }, { id: "t180", name: "6 oylik", price: 55000, coins: 10000 }, { id: "t365", name: "1 yillik", price: 100000, coins: 22000 }];
  const getTariffs = async () => { const d = await C.findOne({ _id: "coin" }); return (d && d.v && d.v.tariffs) || TARIFFS0; };
  const money = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const daysOf = t => { if (!t) return 0; if (t.days != null) return +t.days || 0; const m = /(\d+)\s*(kun|oy|yil)/i.exec(t.name || ""); return m ? m[1] * { kun: 1, oy: 30, yil: 365 }[m[2].toLowerCase()] : 0; };
  const tfText = t => `${t.coins} tanga${daysOf(t) ? " + " + daysOf(t) + " kun obuna" : ""}`;
  async function pickTariff(cid, tf) { // tanlangan tarif: narx va to'lov ma'lumoti
    await TU.updateOne({ _id: cid }, { $set: { tf }, $setOnInsert: { first: Date.now() } }, { upsert: true });
    await say(cid, `🪙 <b>${esc(tf.name)}</b>: ${tfText(tf)}\nNarxi: <b>${money(tf.price)} so'm</b>\n\nPastdagi ma'lumot bo'yicha to'lov qiling, so'ng «To'ladim» ni bosing.`);
    await sendPayInfo(cid);
  }
  async function showTariffs(cid) {
    const tfs = await getTariffs();
    await say(cid, "🪙 <b>Tarif sotib olish</b>\nTarifni tanlang:", tfs.map(x => [{ text: `${x.name} — ${tfText(x)} — ${money(x.price)} so'm`, callback_data: "tf:" + x.id }]));
  }
  async function grantCoins(uid, n) { // akkaunt bo'lsa hamyoniga, bo'lmasa ID bo'yicha kutib turadi (akkauntga kirganda qo'shiladi)
    const ACC = db.collection("acc"), a = uid ? await ACC.findOne({ uid }) : null;
    if (a) await ACC.updateOne({ _id: a._id }, { $inc: { "w.p": n } }); else await D.updateOne({ _id: uid }, { $inc: { cp: n } }, { upsert: true });
  }
  // To'lov matni: qo'lda yozilgan HTML teglari ham, Telegram'ning o'z formati (qalin, kursiv...) ham saqlanadi
  function htmlOf(text, entities) {
    const TAG = { bold: "b", italic: "i", underline: "u", strikethrough: "s", spoiler: "tg-spoiler", code: "code", pre: "pre", blockquote: "blockquote", expandable_blockquote: "blockquote expandable", text_link: "a", custom_emoji: "tg-emoji" };
    const open = {}, close = {};
    for (const e of [...(entities || [])].sort((a, b) => a.offset - b.offset || b.length - a.length)) {
      const t = TAG[e.type]; if (!t) continue;
      const attrs = e.type == "text_link" ? ` href="${String(e.url).replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"` : e.type == "custom_emoji" ? ` emoji-id="${e.custom_emoji_id}"` : "";
      (open[e.offset] = open[e.offset] || []).push(`<${t}${attrs}>`);
      (close[e.offset + e.length] = close[e.offset + e.length] || []).unshift(`</${t.split(" ")[0]}>`);
    }
    const known = /^<\/?(b|strong|i|em|u|ins|s|strike|del|a|code|pre|blockquote|tg-spoiler|tg-emoji|span)(\s[^<>]*)?>/i;
    let out = "";
    for (let i = 0; i <= text.length; i++) {
      out += (close[i] || []).join("") + (open[i] || []).join("");
      if (i == text.length) break;
      const c = text[i];
      if (c == "<" && !known.test(text.slice(i))) out += "&lt;";
      else if (c == "&" && !/^&(lt|gt|amp|quot|#\d+|#x[0-9a-f]+);/i.test(text.slice(i))) out += "&amp;";
      else out += c;
    }
    return out;
  }
  const payCfg = async () => (await C.findOne({ _id: "pay" })) || {};
  async function sendPay(id, c) { // noto'g'ri HTML bo'lsa xato qaytaradi
    const kb = { inline_keyboard: [[{ text: "To'ladim✅", callback_data: "paid" }]] };
    const text = c.caption || "To'lov ma'lumoti hali kiritilmagan. Iltimos, admin bilan bog'laning: https://telegram.me/Shadow_Sxi";
    if (c.photo) return tg("sendPhoto", { chat_id: id, photo: c.photo, caption: c.caption || "", parse_mode: "HTML", reply_markup: kb });
    return tg("sendMessage", { chat_id: id, text, parse_mode: "HTML", reply_markup: kb });
  }
  async function sendPayInfo(id) {
    const c = await payCfg();
    try { return await sendPay(id, c); } catch (e) { // eski matnda HTML xato bo'lsa, oddiy matn sifatida yuboriladi
      if (!/parse entities/i.test(e.message)) throw e;
      const kb = { inline_keyboard: [[{ text: "To'ladim✅", callback_data: "paid" }]] };
      return c.photo ? tg("sendPhoto", { chat_id: id, photo: c.photo, caption: c.caption, reply_markup: kb }) : tg("sendMessage", { chat_id: id, text: c.caption, reply_markup: kb });
    }
  }
  async function grant(adminId, req, days) {
    const d = await D.findOne({ _id: req.uid }), from = Math.max(Date.now(), (d && d.premium) || 0), until = from + days * 864e5;
    await D.updateOne({ _id: req.uid }, { $set: { premium: until } }, { upsert: true });
    return until;
  }
  async function payHandle(u) {
    if (!TU) return false;
    if (u.callback_query) {
      const q = u.callback_query, from = q.from.id, data = q.data || "", cid = q.message && q.message.chat.id;
      if (!/^(paid|skip|g:|gc:|d:|tf:)/.test(data) || !cid) return false;
      tg("answerCallbackQuery", { callback_query_id: q.id }).catch(() => {});
      if (data == "paid") { const tu = await TU.findOne({ _id: cid }); if (!tu || !tu.tf) { await showTariffs(cid); return true; } await TU.updateOne({ _id: cid }, { $set: { st: "chek" }, $setOnInsert: { first: Date.now() } }, { upsert: true }); await say(cid, "Chekni yuboring (rasm, fayl yoki video)."); return true; }
      if (data == "skip") { const t = await TU.findOne({ _id: cid }); if (t && t.st == "izoh") await finishReq(cid, t, ""); return true; }
      if (data.startsWith("tf:")) { // foydalanuvchi tanga paketini tanlaydi
        const tf = (await getTariffs()).find(x => x.id == data.slice(3)); if (!tf) { await showTariffs(cid); return true; }
        await pickTariff(cid, tf); return true;
      }
      if (!ADMINS.has(String(from))) return true;
      const rid = data.slice(data.startsWith("gc:") ? 3 : 2), req = await PQ.findOne({ _id: rid });
      if (!req) { await say(cid, "So'rov topilmadi."); return true; }
      if (req.status != "new") { await say(cid, "Bu chek allaqachon ko'rib chiqilgan: " + (req.status == "done" ? "obuna berilgan ✅" : "bekor qilingan ✕")); return true; }
      if (data.startsWith("gc:")) { // tarifda yozilgan hamma narsani (tanga + obuna) bitta bosishda berish
        const n = (req.tf && req.tf.coins) || 0, days = daysOf(req.tf); if (!n) { await say(cid, "Bu so'rovda tarif yo'q."); return true; }
        const took = await PQ.updateOne({ _id: rid, status: "new" }, { $set: { status: "done", coins: n, days, by: from, end: Date.now() } }); // ikki admin bir vaqtda bossa ham bir marta beriladi
        if (!took.modifiedCount) { await say(cid, "Bu chek allaqachon ko'rib chiqilgan."); return true; }
        await grantCoins(req.uid, n); const until = days ? await grant(from, req, days) : 0;
        tg("editMessageReplyMarkup", { chat_id: cid, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
        await tg("sendMessage", { chat_id: req.tg, text: `Chekingiz qabul qilindi ✅\nHisobingizga <b>${n} tanga</b> qo'shildi 🪙${until ? `\nObuna <b>${fd(until)}</b> gacha amal qiladi.` : ""}`, parse_mode: "HTML", reply_markup: { inline_keyboard: [[{ text: "Ilovaga qaytish", url: SITEBASE + "/Profile" }]] } }).catch(() => {});
        await say(cid, `✅ Berildi: ${esc(req.name || "")} (ID ${req.uid}) — ${n} tanga${days ? `, ${days} kun obuna (${fd(until)} gacha)` : ""}.`); return true;
      }
      if (data.startsWith("g:")) { await TU.updateOne({ _id: cid }, { $set: { st: "days", req: rid, am: q.message.message_id }, $setOnInsert: { first: Date.now() } }, { upsert: true }); await say(cid, "Necha kunga bermoqchisiz foydalanuvchiga obunani?\n(faqat raqam yozing, masalan: 30 · bekor qilish: /cancel)"); return true; }
      await PQ.updateOne({ _id: rid }, { $set: { status: "denied", by: from, end: Date.now() } });
      tg("editMessageReplyMarkup", { chat_id: cid, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
      await tg("sendMessage", { chat_id: req.tg, text: "Chekingiz qabul qilinmadi\nChekingiz soxta yoki umuman chek bo'lmagan bo'lsa kerak!\nIlovaga kiring va qayta Obuna olish tugmasini bosing", reply_markup: { inline_keyboard: [[{ text: "Profilga kirish", url: SITEBASE + "/Profile" }]] } }).catch(() => {});
      await say(cid, "✕ Bekor qilindi, foydalanuvchiga xabar yuborildi."); return true;
    }
    const m = u.message; if (!m || !m.from || m.chat.type !== "private") return false;
    const id = m.chat.id, text = (m.text || "").trim(), adm = ADMINS.has(String(m.from.id)), t = await TU.findOne({ _id: id });
    const lm = /^\/start\s+L_([a-f0-9]{16,40})\s*$/i.exec(text); // Telegram orqali kirish (ilovadan)
    if (lm) {
      const ACC = db.collection("acc"), ACODE = db.collection("acode"), doc = await ACODE.findOne({ _id: "tg:" + lm[1].toLowerCase() });
      if (!doc) { await say(id, "Kirish so'rovi eskirgan. Ilovada «Telegram orqali kirish» ni qaytadan bosing."); return true; }
      const name = [m.from.first_name, m.from.last_name].filter(Boolean).join(" ") || m.from.username || "Foydalanuvchi", sub = "tg" + m.from.id;
      let pic = ""; // profil rasmi R2 ga ko'chiriladi (Telegram havolasida bot kaliti bor, uni ochib bo'lmaydi)
      try { if (store) { const ph = await tg("getUserProfilePhotos", { user_id: m.from.id, limit: 1 }), sz = ph.photos && ph.photos[0]; if (sz && sz.length) { const f = await tg("getFile", { file_id: sz[sz.length - 1].file_id }), rr = await fetch("https://api.telegram.org/file/bot" + TOKEN + "/" + f.file_path); if (rr.ok) pic = await store.put("av/" + m.from.id + "-" + Date.now().toString(36) + ".jpg", Buffer.from(await rr.arrayBuffer()), "image/jpeg"); } } } catch (e) { console.error("avatar:", e.message); }
      await ACC.updateOne({ _id: sub }, { $set: { name, tg: m.from.id, username: m.from.username || "", email: "", at: Date.now(), ...(pic ? { picture: pic } : {}) }, $setOnInsert: { first: Date.now() } }, { upsert: true });
      await ACODE.updateOne({ _id: doc._id }, { $set: { done: true, sub } });
      await TU.updateOne({ _id: m.from.id }, { $set: { uid: doc.uid, name, username: m.from.username || "" }, $setOnInsert: { first: Date.now() } }, { upsert: true }); // to'lov uchun ham shu ID ishlaydi
      await say(id, "✅ Kirish tasdiqlandi, <b>" + esc(name) + "</b>!\nEndi AniManxwa ilovasiga qayting, u o'zi kiradi."); return true;
    }
    const sm = /^\/start\s+Obuna_(?:Tarif_(\d{1,2})_User_ID_)?(\d{10,40})\s*$/i.exec(text);
    if (sm) { await TU.updateOne({ _id: id }, { $set: { uid: sm[2], name: [m.from.first_name, m.from.last_name].filter(Boolean).join(" "), username: m.from.username || "", st: null, at: Date.now() }, $unset: { tf: "" }, $setOnInsert: { first: Date.now() } }, { upsert: true });
      const tf = sm[1] ? (await getTariffs())[+sm[1] - 1] : null;
      if (tf) await pickTariff(id, tf); else await showTariffs(id);
      return true; }
    if (adm && /^\/tolov\b/i.test(text)) { await TU.updateOne({ _id: id }, { $set: { st: "payimg" }, $setOnInsert: { first: Date.now() } }, { upsert: true }); const c = await payCfg(); await say(id, "💳 To'lov ma'lumotini sozlash: rasm yuboring (karta rasmi), rasm tagiga (izoh) karta raqami va ko'rsatmani yozing.\nQalin, kursiv va h.k. uchun Telegram formatidan yoki HTML teglaridan foydalaning, masalan: &lt;b&gt;matnim&lt;/b&gt;, &lt;code&gt;karta raqami&lt;/code&gt; (bosilsa nusxalanadi).\nBekor qilish: /cancel" + (c.caption ? "\n\nHozirgi matn:\n" + esc(c.caption) : "")); return true; }
    const om = adm && /^\/obuna\s+(\d{10,40})\s+(\d{1,4})\s*$/i.exec(text);
    if (om) { const until = await grant(id, { uid: om[1] }, +om[2]); await say(id, `✅ ${om[1]} ga ${om[2]} kunga obuna berildi (${fd(until)} gacha).`); return true; }
    if (adm && /^\/cancel/i.test(text) && t && t.st) { await setSt(id, null); await say(id, "Bekor qilindi."); return true; }
    if (t && t.st == "payimg" && adm) {
      if (!m.photo) { await say(id, "Rasm yuboring (izohi bilan)."); return true; }
      const nc = { photo: m.photo[m.photo.length - 1].file_id, caption: htmlOf(m.caption || "", m.caption_entities) };
      try { await sendPay(id, nc); } catch (e) { await say(id, "⚠️ Telegram bu matnni qabul qilmadi (HTML xato bo'lishi mumkin): " + esc(e.message) + "\nRasmni to'g'rilangan izoh bilan qayta yuboring yoki /cancel."); return true; }
      await C.updateOne({ _id: "pay" }, { $set: nc }, { upsert: true });
      await setSt(id, null); await say(id, "✅ To'lov ma'lumoti saqlandi. Foydalanuvchilarga yuqoridagidek ko'rinadi."); return true;
    }
    if (t && t.st == "days" && adm) {
      const n = /^\d{1,4}$/.test(text) ? +text : 0; if (n < 1) { await say(id, "Kun sonini raqam bilan yozing (1 dan 3650 gacha). Bekor qilish: /cancel"); return true; }
      const req = await PQ.findOne({ _id: t.req }); await setSt(id, null);
      if (!req || req.status != "new") { await say(id, "Bu chek allaqachon ko'rib chiqilgan."); return true; }
      const until = await grant(id, req, n);
      await PQ.updateOne({ _id: req._id }, { $set: { status: "done", days: n, until, by: m.from.id, end: Date.now() } });
      if (t.am) tg("editMessageReplyMarkup", { chat_id: id, message_id: t.am, reply_markup: { inline_keyboard: [] } }).catch(() => {});
      await tg("sendMessage", { chat_id: req.tg, text: `Chekingiz qabul qilindi ✅, Sizga ${n}-kunga obuna berildi\nObuna ${fd(until)} gacha amal qiladi.` }).catch(() => {});
      await say(id, `✅ Berildi: ${esc(req.name || "")} (ID ${req.uid}) — ${n} kun, ${fd(until)} gacha.`); return true;
    }
    if (t && t.st == "chek" && !adm || t && t.st == "chek" && adm) {
      const k = m.photo ? "photo" : m.document ? "document" : m.video ? "video" : m.video_note ? "video" : "";
      if (!k) { await say(id, "Chekni rasm, fayl yoki video qilib yuboring."); return true; }
      await setSt(id, "izoh", { cm: m.message_id }); await say(id, "Adminga berilishi kerak bo'lgan tushuntirish bo'lsa yozing", [[{ text: "O'tkazib yuborish", callback_data: "skip" }]]); return true;
    }
    if (t && t.st == "izoh") { if (!text) { await say(id, "Matn yozing yoki «O'tkazib yuborish» ni bosing.", [[{ text: "O'tkazib yuborish", callback_data: "skip" }]]); return true; } await finishReq(id, t, text.slice(0, 600)); return true; }
    if (!adm) { if (await uploader(m.from.id)) return false; await menyu.hint(id, m.from); return true; } // tarjimon bo'lmagan foydalanuvchiga menyu
    return false;
  }
  async function finishReq(id, t, comment) {
    const rid = crypto.randomBytes(5).toString("hex"), d = t.uid ? await D.findOne({ _id: t.uid }) : null;
    await PQ.insertOne({ _id: rid, tf: t.tf || null, tg: id, uid: t.uid || "", name: t.name || "", username: t.username || "", comment, status: "new", at: Date.now() });
    await setSt(id, null);
    await say(id, "Chekingiz qabul qilindi, 1-2 soatlarda tarifingiz hisobingizga qo'shib beriladi");
    const cap = `🧾 Yangi chek\nFoydalanuvchi: ${t.name || "-"}${t.username ? " (@" + t.username + ")" : ""}\nTelegram ID: ${id}\nIlova ID: ${t.uid || "-"}\nHozirgi obuna: ${d && d.premium > Date.now() ? fd(d.premium) + " gacha" : "yo'q"}\n${t.tf ? "Tarif: " + t.tf.name + " — " + tfText(t.tf) + " — " + t.tf.price + " so'm\n" : ""}Izoh: ${comment || "-"}`;
    const kb = { inline_keyboard: [...(t.tf ? [[{ text: `✅ ${tfText(t.tf)} ber`, callback_data: "gc:" + rid }]] : []), [{ text: "Bekor qilish", callback_data: "d:" + rid }]] };
    for (const a of ADMINS) tg("copyMessage", { chat_id: a, from_chat_id: id, message_id: t.cm, caption: cap.slice(0, 1000), reply_markup: kb }).catch(e => { console.error("chek:", e.message); say(a, cap, kb.inline_keyboard); });
  }


  // ================= REELS: admin botga video yuboradi -> manga tanlaydi -> tayyor =================
  const RLS = new Map(), RLC = db && db.collection("reels");
  const rx = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  async function reelFinish(id, st, mid) {
    RLS.delete(id);
    const mg = await M.findOne({ _id: mid }, { projection: { title: 1 } }); if (!mg) return say(id, "Manga topilmadi.");
    await say(id, "⏳ Video R2 ga yuklanmoqda...");
    try {
      const f = await tg("getFile", { file_id: st.fid }), r = await fetch("https://api.telegram.org/file/bot" + TOKEN + "/" + f.file_path);
      if (!r.ok) throw Error("Telegram faylni bermadi (" + r.status + ")");
      const ct = /webm/.test(st.mime) ? "video/webm" : "video/mp4", buf = Buffer.from(await r.arrayBuffer());
      const src = await store.put("r/" + Date.now().toString(36) + "-" + crypto.randomBytes(5).toString("hex") + (ct == "video/webm" ? ".webm" : ".mp4"), buf, ct);
      const lines = String(st.cap || "").split("\n").map(x => x.trim()).filter(Boolean);
      await RLC.insertOne({ _id: crypto.randomBytes(6).toString("hex"), mid, src, title: (lines[0] || "").slice(0, 100), text: lines.slice(1).join(" ").slice(0, 300), likes: 0, views: 0, at: Date.now() });
      await say(id, `✅ Reels qo'shildi: <b>${esc(mg.title)}</b>`);
    } catch (e) { console.error("reel:", e.message); await say(id, "❌ Xato: " + esc(e.message)); }
  }
  async function reelLink(u) { // foydalanuvchi zerion.uz/reels/<id> havolasini yuborsa, bot videoni yuboradi
    const m = u.message; if (!m || !m.text || !m.chat || m.chat.type !== "private" || !RLC) return false;
    const x = /\/reels\/([a-f0-9]{6,20})/i.exec(m.text); if (!x) return false;
    const id = m.chat.id, rl = await RLC.findOne({ _id: x[1].toLowerCase(), status: { $ne: "pending" } });
    if (!rl) { await say(id, "Bu reels topilmadi yoki o'chirilgan."); return true; }
    const mg = await M.findOne({ _id: rl.mid }, { projection: { title: 1, type: 1, age: 1 } });
    if (mg && mg.age >= 18 && !ADMINS.has(String(m.from.id))) { await say(id, "Bu video faqat 18+ foydalanuvchilar uchun. Ilovada ko'ring."); return true; }
    const sl = String((mg && mg.title) || "").toLowerCase().replace(/[ʻ'’‘`]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    const cap = ("🎬 " + ((mg && mg.title) || "") + (rl.title ? " — " + rl.title : "") + (mg ? "\n📖 O'qish: " + SITEBASE + "/" + String(mg.type || "manga").toLowerCase() + "/" + sl + "/" : "")).slice(0, 1000);
    try {
      let size = 0; try { size = +((await fetch(rl.src, { method: "HEAD" })).headers.get("content-length") || 0); } catch (e) { }
      if (size && size <= 20 * 1024 * 1024) { await tg("sendVideo", { chat_id: id, video: rl.src, caption: cap, supports_streaming: true }); }
      else if (size && size <= 49 * 1024 * 1024) {
        const buf = Buffer.from(await (await fetch(rl.src)).arrayBuffer()), fd = new FormData(); fd.append("chat_id", String(id)); fd.append("caption", cap); fd.append("supports_streaming", "true"); fd.append("video", new Blob([buf], { type: "video/mp4" }), "reels.mp4");
        const r = await fetch("https://api.telegram.org/bot" + TOKEN + "/sendVideo", { method: "POST", body: fd }); if (!r.ok) throw Error("Telegram: " + r.status);
      } else await say(id, cap + "\n\nVideo juda katta, Telegram'ga yuborib bo'lmadi: " + esc(rl.src));
    } catch (e) { console.error("reelLink:", e.message); await say(id, cap + "\n\n" + esc(rl.src)); }
    return true;
  }
  async function reelHandle(u) {
    if (!store || !RLC) return false;
    if (u.callback_query) {
      const q = u.callback_query, data = q.data || "", id = q.message && q.message.chat.id;
      if (!/^rl:/.test(data) || !id) return false;
      tg("answerCallbackQuery", { callback_query_id: q.id }).catch(() => {});
      if (!ADMINS.has(String(q.from.id))) return true;
      const st = RLS.get(id); if (!st) { await say(id, "Sessiya tugagan, videoni qayta yuboring."); return true; }
      if (data == "rl:x") { RLS.delete(id); await say(id, "Bekor qilindi."); return true; }
      await reelFinish(id, st, +data.slice(3)); return true;
    }
    const m = u.message; if (!m || m.chat.type !== "private" || !m.from || !ADMINS.has(String(m.from.id))) return false;
    const id = m.chat.id, text = (m.text || "").trim(), vid = m.video || (m.document && /^video\//.test(m.document.mime_type || "") ? m.document : null);
    if (vid && !SS.has(id)) {
      if ((vid.file_size || 0) > 20 * 1024 * 1024) { await say(id, "❌ Telegram botlarga 20 MB dan katta faylni yuklab olishga ruxsat bermaydi. Kattaroq video uchun ilovadagi «＋ Reels» yoki zerion.uz/admin.html dan foydalaning."); return true; }
      RLS.set(id, { fid: vid.file_id, mime: vid.mime_type || "video/mp4", cap: m.caption || "" });
      await say(id, "🎬 Video qabul qilindi. Qaysi manga uchun? Nomini yozing (bekor qilish: /cancel).\nVideo izohining birinchi qatori sarlavha bo'ladi."); return true;
    }
    const st = RLS.get(id); if (!st) return false;
    if (/^\/cancel/i.test(text)) { RLS.delete(id); await say(id, "Bekor qilindi."); return true; }
    if (!text || text.startsWith("/")) return false;
    const l = await M.find({ title: { $regex: rx(text), $options: "i" } }, { projection: { title: 1, type: 1 } }).limit(8).toArray();
    if (!l.length) { await say(id, "Bunday manga topilmadi. Nomini boshqacha yozing yoki /cancel."); return true; }
    if (l.length == 1) { await reelFinish(id, st, l[0]._id); return true; }
    await say(id, "Qaysi biri?", [...l.map(x => [{ text: `${x.title} (${x.type})`, callback_data: "rl:" + x._id }]), [{ text: "Bekor qilish", callback_data: "rl:x" }]]); return true;
  }

  async function restore() {
    for (const d of await C.find({ _id: { $regex: "^sess:" } }).toArray()) {
      const id = Number(d._id.slice(5)); try {
        if (SS.has(id)) continue;
        const mg = await M.findOne({ _id: d.mgId }), todo = (d.files || []).filter(f => !f.done);
        if (!mg || (!todo.length && !d.wantSave)) { await C.deleteOne({ _id: d._id }); continue; }
        const s = Object.assign(fresh(), { mg, by: d.by || null, step: "files", num: d.num, to: d.to || 0, multi: d.multi, vip: d.vip, wantSave: d.wantSave && todo.length > 0, saved: d.saved || [] });
        SS.set(id, s); say(id, `♻️ Server yangilandi. «${esc(mg.title)}»: ${todo.length} ta fayl avtomatik qayta tayyorlanmoqda${d.wantSave ? ", tayyor bo'lgach o'zi saqlaydi" : ""}.`);
        for (const f of todo) enqueue(id, s, { ...f, out: null, resumed: true });
      } catch (e) { console.error("restore:", e.message); }
    }
  }
  setTimeout(() => restore().catch(e => console.error("restore:", e.message)), +process.env.RESTORE_DELAY_MS || 25000); // eski nusxa to'xtashi uchun biroz kutiladi
  process.on("SIGTERM", () => { for (const [id, s] of SS) if (s.step == "files" && (s.pending || s.busy)) say(id, "♻️ Server yangilanmoqda. Ish bir-ikki daqiqadan keyin avtomatik davom etadi, qayta yubormang."); setTimeout(() => process.exit(0), 1500); });
  // ---- rollar: admin yoki tarjimon (tg<ID> akkaunti va tarjimonlik muddati tugamagan) ----
  const ACCS = db.collection("acc"), isTr = a => !!(a && a.tr && a.tr.until > Date.now() && !a.trban), accOf = id => ACCS.findOne({ _id: "tg" + id });
  let POL = { t: 0, who: "admin" };
  const getPolicy = async () => { if (Date.now() - POL.t > 10000) { const d = await C.findOne({ _id: "trpol" }); POL = { t: Date.now(), who: (d && d.who) || "admin" }; } return POL.who; };
  const setPolicy = async who => { await C.updateOne({ _id: "trpol" }, { $set: { who } }, { upsert: true }); POL = { t: Date.now(), who }; };
  const access = async uid => { if (ADMINS.has(String(uid))) return "admin"; if ((await getPolicy()) != "translators") return null; return isTr(await accOf(uid)) ? "translator" : null; }; // tarjima funksiyasiga ruxsat
  const denied = async uid => (await getPolicy()) == "translators" ? "🎓 Tarjima funksiyasi faqat <b>tarjimonlar</b> uchun. Tarjimon bo'lish: /start → «🎓 Tarjimon bo'lish»." : "🔒 Tarjima funksiyasi hozircha yopiq.";
  const uploader = async uid => { if (ADMINS.has(String(uid))) return { admin: true }; const a = await accOf(uid); return isTr(a) ? { sub: "tg" + uid, a } : null; }; // manga yuklash huquqi
  const ownerOk = async s => { if (!s.by) return true; const [a, mg] = await Promise.all([ACCS.findOne({ _id: s.by }), M.findOne({ _id: s.mg._id }, { projection: { owner: 1 } })]); return isTr(a) && !!mg && mg.owner === s.by; };
  const modNotice = (s, text) => { for (const a of ADMINS) tg("sendMessage", { chat_id: a, text, parse_mode: "HTML", reply_markup: { inline_keyboard: [[{ text: "🚫 Tarjimonni bloklash", callback_data: "mod:ban:" + s.by }]] } }).catch(() => {}); };
  let GQ = Promise.resolve(); const gate = fn => { const r = GQ.then(fn); GQ = r.catch(() => {}); return r; }; // fayllarni tayyorlash butun serverda navbat bilan (RAM uchun)
  function beginUpload(id, mg, by) { const old = SS.get(id); if (old) wipe(old); SS.set(id, Object.assign(fresh(), { mg, step: "num", by: by || null })); const f = info(mg); return say(id, f.text, [[{ text: "📚 Ko'p bob", callback_data: "multi" }, { text: "➕ " + f.next, callback_data: "num:" + f.next }]]); }
  const tarjima = require("./tarjima")({ tg, say, esc, ADMINS, C, db, TOKEN, sharp, dl, mtGet, renderPdf, estScale, MT_ON, LIMIT, MAXBIG, memCap, access, denied, getPolicy, setPolicy }); // /tarjima va /tarjima_sozlash
  const loader = async id => { const mc = await C.findOne({ _id: "menu" }); if (!mc || !mc.loading) return async () => {}; const r = await tg("sendSticker", { chat_id: id, sticker: mc.loading }).catch(() => null); return async () => { if (r) tg("deleteMessage", { chat_id: id, message_id: r.message_id }).catch(() => {}); }; }; // «yuklanmoqda» stikeri: ish tugashi bilan o'chadi
  const kanal = require("./kanal")({ tg, say, esc, ADMINS, C, db, M, sharp, TOKEN, slug, accOf, loader }); // kanal/guruh postlari va «Bot orqali o'qish»
  const menyu = require("./menyu")({ tg, say, esc, ADMINS, C, db, M, P, sharp, dl, up, bz, slug, reset, beginUpload, uploader, isTr, accOf, getPolicy, loader, kanal, tarjimaAccess: access, tarjimaDenied: denied, tarjima: () => tarjima }); // /start menyu, profil, bildirishnoma, tarjimon yuklashi
  const medit = require("./mangaedit")({ app, tg, say, ADMINS, dl, db }); // /MangaEdit
  const post = require("./post")({ tg, say, esc, ADMINS, M, db, kanal }); // /post
  const yuklab = require("./yuklab")({ tg, say, ADMINS, C, TOKEN, mtClient, MT_ON }); // ilovani bot orqali berish
  const pub = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || process.env.RAILWAY_STATIC_URL || process.env.RAILWAY_PUBLIC_DOMAIN || "";
  const agent = require("./agent")({ app, tg, say, esc, ADMINS, C, TOKEN, API_ID, API_HASH, base: pub && (/^https?:\/\//i.test(pub) ? pub : "https://" + pub).replace(/\/+$/, "") }); // /agent va /agent_settings
  const saqlash = require("./saqlash")({ say, esc, ADMINS, userClient: agent.userClient, mtClient, MT_ON }); // /saqla
  const TG_GIVE = new Map(); // tanga berish: admin id -> { uid }
  async function giveHandle(u) {
    const q = u.callback_query, m = u.message, from = q ? q.from : m && m.from; if (!from || !ADMINS.has(String(from.id))) return false;
    const id = q ? q.message && q.message.chat.id : m.chat.id, t = q ? "" : (m.text || "").trim();
    if ((q && q.data === "tg:start") || /^\/tanga(@\w+)?$/i.test(t)) { if (q) tg("answerCallbackQuery", { callback_query_id: q.id }).catch(() => {}); TG_GIVE.set(id, {}); await say(id, "🪙 Foydalanuvchining ID raqamini yuboring (ilova profilidagi ID). Bekor: /cancel"); return true; }
    const s = !q && TG_GIVE.get(id); if (!s) return false;
    if (t.startsWith("/")) { TG_GIVE.delete(id); return false; }
    if (!s.uid) { const uid = t.replace(/\s/g, ""); if (!/^\d{10,40}$/.test(uid)) { await say(id, "ID faqat raqamlardan iborat. Qayta yuboring."); return true; } s.uid = uid; await say(id, "Nechta tanga berilsin?"); return true; }
    try { const x = await require("./tanga")(db, s.uid, t); TG_GIVE.delete(id); await say(id, `✅ ${x.n} tanga berildi.${x.tgSent ? " Telegramga xabar ketdi." : " Xabar ilova bildirishnomasida ko'rinadi."}${x.login ? "" : " Tanga akkauntga kirgach qo'shiladi."}`); }
    catch (e) { await say(id, "❌ " + esc(e.message)); }
    return true;
  }
  const rawBase = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || process.env.RAILWAY_STATIC_URL || process.env.RAILWAY_PUBLIC_DOMAIN;
  const base = rawBase && (/^https?:\/\//i.test(rawBase) ? rawBase : "https://" + rawBase).replace(/\/+$/, "");
  const inline = require("./inline")({ app, tg, M, db, sharp, base, kanal }); // @bot nom — inline qidiruv
  const TAPS = { n: 0, last: "" }; // tugma bosilishi botga yetib kelyaptimi (/holat da ko'rinadi)
  const taken = (u, who) => { if (u.callback_query) console.log("tugmani oldi:", who); };
  async function handle(u) {
    if (u.callback_query) { TAPS.n++; TAPS.last = String(u.callback_query.data || ""); const q = u.callback_query, fid = String((q.from && q.from.id) || ""); console.log("tugma keldi:", TAPS.last, `bosgan=${fid} admin=${ADMINS.has(fid)} xabar=${q.message ? q.message.chat.type : "yo'q"}`); }
    // tugma bosilganda xabar ma'lumoti kelmasa: shaxsiy chatda chat ID bosgan odamning ID siga teng, javob yangi xabar bo'lib boradi
    const cq = u.callback_query;
    if (cq && !cq.message && cq.from) {
      console.log("tugmada xabar yo'q, kelgan maydonlar:", Object.keys(cq).join(","));
      cq.message = { message_id: 0, chat: { id: cq.from.id, type: "private" } };
    }
    if (u.inline_query) return inline.handle(u).catch(e => console.error("inline:", e.message));
    // shu botning inline posti chatga tushsa, unga qayta javob berilmaydi
    if (u.message && u.message.via_bot && String(u.message.via_bot.id) === TOKEN.split(":")[0]) return;
    if (await agent.handle(u).catch(e => (console.error("agent:", e), false))) return taken(u, "agent");
    if (await saqlash.handle(u).catch(e => (console.error("saqlash:", e), false))) return taken(u, "saqlash");
    if (await yuklab.handle(u).catch(e => (console.error("yuklab:", e), false))) return taken(u, "yuklab");
    if (await post.handle(u).catch(e => (console.error("post:", e), false))) return taken(u, "post");
    if (await giveHandle(u).catch(e => (console.error("tanga:", e), false))) return taken(u, "tanga");
    if (await medit.handle(u).catch(e => (console.error("medit:", e), false))) return taken(u, "medit");
    if (await tarjima.handle(u).catch(e => (console.error("tarjima:", e), false))) return taken(u, "tarjima");
    if (await kanal.handle(u).catch(e => (console.error("kanal:", e), false))) return taken(u, "kanal");
    if (await menyu.handle(u).catch(e => (console.error("menyu:", e), false))) return taken(u, "menyu");
    if (await reelLink(u).catch(e => (console.error("reelLink:", e), false))) return taken(u, "reelLink");
    if (await reelHandle(u).catch(e => (console.error("reel:", e), false))) return taken(u, "reel");
    if (await payHandle(u).catch(e => (console.error("pay:", e), false))) return taken(u, "pay");
    if (u.callback_query) {
      const q = u.callback_query; tg("answerCallbackQuery", { callback_query_id: q.id }).catch(e => console.error("answerCallbackQuery:", e.message));
      const id = q.message && q.message.chat.id, who = id ? await uploader(q.from.id) : null; if (!who) return console.log("tugma rad etildi: huquq yo'q yoki xabar yo'q");
      const s = SS.get(id), d = q.data || ""; console.log("yuklash tugmasi:", d, s ? `qadam=${s.step} band=${!!s.busy}` : "sessiya yo'q"); if (!s) return say(id, "Havola kiriting."); if (s.busy) return; if (who.sub && s.by !== who.sub) return;
      if (d == "cancel") { reset(id); return say(id, "Bekor qilindi. Havola kiriting."); }
      if (d == "save") return s.pending ? say(id, "Hali tayyorlanmoqda, kuting...") : save(id, s);
      if (d == "multi") { s.multi = true; s.step = "num"; return say(id, "📚 <b>Ko'p bob rejimi</b>\nBoshlang'ich bob raqamini kiriting (masalan: 1). Yuboradigan har bir PDF alohida bob bo'ladi: birinchi fayl shu raqamdan, keyingilari ketma-ket."); }
      if (d.startsWith("num:")) { s.multi = false; return setNum(id, s, d.slice(4)); }
      if (d.startsWith("vip:")) { if (s.step != "vip") return; s.vip = d.slice(4) == "1"; s.step = "files"; return askFiles(id, s); }
      return;
    }
    const m = u.message;
    if (m && m.chat.type === "private" && m.from && ADMINS.has(String(m.from.id)) && /^\/holat(@\w+)?\s*$/i.test(m.text || "")) {
      const w = await tg("getWebhookInfo").catch(() => ({}));
      let host = "yo'q"; try { host = new URL(w.url).host; } catch (e) {}
      const ver = (process.env.RAILWAY_GIT_COMMIT_SHA || process.env.RENDER_GIT_COMMIT || "").slice(0, 7) || "noma'lum";
      return say(m.chat.id, `Kod versiyasi: <code>${ver}</code>\nWebhook: ${esc(host)}\nOxirgi xato: ${esc(w.last_error_message || "yo'q")}\n${LOCAL ? "💻 Kompyuteringiz online" : "☁️ Bot serverda ishlayapti (kompyuter o'chiq)"}\nRAM: ${mb()} MB · Ishlash: ${Math.round(process.uptime() / 60)} daq · Sessiyalar: ${SS.size}\nTelegram yuboradigan turlar: ${esc((w.allowed_updates || []).join(", ") || "standart")}\nKutayotgan: ${w.pending_update_count || 0}\nKelgan tugma bosishlar: ${TAPS.n}${TAPS.last ? " (oxirgisi: " + esc(TAPS.last) + ")" : ""}`);
    }
    // /server: markaziy api.js dan server manzilini qayta o'qiydi va ishlayotganini tekshiradi
    if (m && m.chat.type === "private" && m.from && ADMINS.has(String(m.from.id)) && /^\/server(@\w+)?\s*$/i.test(m.text || "")) {
      try {
        const url = await kanal.refreshApi();
        let holat;
        try { const r = await fetch(url + "/", { signal: AbortSignal.timeout(60000) }); holat = r.ok ? "✅ ishlayapti" : "⚠️ xato: HTTP " + r.status; }
        catch (e) { holat = "❌ javob bermadi: " + e.message; }
        return say(m.chat.id, `🌐 Server manzili:\n<code>${esc(url)}</code>\n${esc(holat)}`);
      } catch (e) { return say(m.chat.id, "❌ Manzilni o'qib bo'lmadi: " + esc(e.message)); }
    }
    if (!m || m.chat.type !== "private" || !m.from) return; const who = await uploader(m.from.id); if (!who) return; // oddiy foydalanuvchiga menyu.js javob beradi
    const id = m.chat.id, text = (m.text || "").trim(), s = sess(id);
    if (s.busy) return say(id, "Jarayon ketmoqda, tugashini kuting...");
    if (/^\/start/i.test(text)) { reset(id); return say(id, "Salom admin - havola kiriting"); }
    if (/^\/cancel/i.test(text)) { reset(id); return say(id, "Bekor qilindi. Havola kiriting."); }
    if (/^\/holat/i.test(text) && who.admin) { const w = await tg("getWebhookInfo").catch(() => ({})); return say(id, `RAM: ${mb()} MB · Ishlash: ${Math.round(process.uptime() / 60)} daq · Sessiyalar: ${SS.size}\nWebhook: kutayotgan ${w.pending_update_count || 0}, oxirgi xato: ${esc(w.last_error_message || "yo'q")}`); }
    if (m.document || m.photo) return onFile(id, s, m);
    if (!text) return;
    const dids = [...text.matchAll(DRIVE)].map(x => x[1]);
    if (dids.length) {
      if (s.step != "files") return say(id, s.step == "num" ? "Avval bob raqamini kiriting." : s.step == "vip" ? "Avval bob turini tanlang: «Obuna» yoki «Bepul» (yuqoridagi tugmalar)." : "Avval havola kiriting.");
      return dids.forEach((d, i) => enqueue(id, s, { mid: m.message_id + i / 100, did: d, name: "Drive fayl", kind: "drive", out: null }));
    }
    const mg = await findManga(text);
    if (mg) { if (who.sub && mg.owner !== who.sub) return say(id, "Bu manga sizniki emas. /yuklash orqali o'z mangangizni tanlang yoki yangisini yarating."); wipe(s); return beginUpload(id, mg, who.sub); }
    if (/(manga|manhwa|manhua|novella)\/|[?&]s=/i.test(text)) return say(id, "Manga topilmadi. Havolani tekshiring.");
    if (/^\d+([.,]\d+)?$/.test(text)) return setNum(id, s, text);
    return say(id, s.step == "link" ? "Havola kiriting." : s.step == "num" ? "Bob raqamini kiriting." : "PDF yoki rasm yuboring.");
  }

  app.post("/tg/" + SECRET, (q, r) => {
    if (q.headers["x-telegram-bot-api-secret-token"] !== SECRET) return r.sendStatus(403);
    r.sendStatus(200);
    handle(q.body || {}).catch(e => console.error("bot:", e));
  });
  const hook = () => tg("setWebhook", { url: base + "/tg/" + SECRET, secret_token: SECRET, allowed_updates: ["message", "callback_query", "inline_query"] });
  const pcOnline = async () => { const p = await C.findOne({ _id: "pc" }); return !!p && Date.now() - p.at < 90000; };
  if (LOCAL) {
    // Kompyuter rejimi: webhook o'chiriladi, xabarlar getUpdates orqali olinadi. Server "pc" belgisiga qarab kutib turadi.
    const beat = () => C.updateOne({ _id: "pc" }, { $set: { at: Date.now() } }, { upsert: true }).catch(e => console.error("pc:", e.message));
    (async () => {
      await beat(); setInterval(beat, 20000);
      process.once("SIGINT", () => C.deleteOne({ _id: "pc" }).finally(() => process.exit(0)));
      let offset = 0, started = false;
      for (;;) {
        try {
          if (!started) { await tg("deleteWebhook"); started = true; tell("💻 Kompyuteringiz online"); console.log("Kompyuter rejimi ishga tushdi"); }
          for (const u of await tg("getUpdates", { offset, timeout: 30, allowed_updates: ["message", "callback_query", "inline_query"] })) { offset = u.update_id + 1; handle(u).catch(e => console.error("bot:", e)); }
        } catch (e) {
          console.error("getUpdates:", e.message); if (/webhook/i.test(e.message)) started = false; // server webhookni qaytarib olgan bo'lsa
          await new Promise(r => setTimeout(r, 5000));
        }
      }
    })();
  } else if (!base) console.error("Webhook URL topilmadi: PUBLIC_URL, RENDER_EXTERNAL_URL yoki Railway public domain kerak");
  else {
    pcOnline().then(async on => { if (on) return; await hook(); console.log("Telegram webhook o'rnatildi, adminlar:", ADMINS.size); tell("🔄 Bot ishga tushdi ✓ (server qayta yuklangan bo'lishi mumkin; jarayon to'xtagan bo'lsa havolani qayta yuboring)"); }).catch(e => console.error("setWebhook xato:", e.message));
    // kompyuter o'chsa, botni serverga qaytaradi
    setInterval(async () => { try { if (await pcOnline()) return; const w = await tg("getWebhookInfo"); const railway = !!(process.env.RAILWAY_PUBLIC_DOMAIN || process.env.RAILWAY_STATIC_URL); // Railway asosiy bot: webhook boshqa manzilga o'tib qolsa qaytarib oladi
      if (!w.url) { await hook(); tell("☁️ Kompyuter o'chdi, bot yana serverda"); }
      else if (w.url === base + "/tg/" + SECRET && w.allowed_updates && !w.allowed_updates.includes("callback_query")) { await hook(); console.log("Webhook tuzatildi: tugmalar (callback_query) o'chib qolgan edi:", w.allowed_updates.join(",")); }
      else if (railway && w.url !== base + "/tg/" + SECRET) { await hook(); console.log("Webhook qayta o'rnatildi (boshqa manzilga o'tib qolgan edi)"); } } catch (e) { console.error("webhook qaytarish:", e.message); } }, 60000);
  }
  return { onChapter: kanal.onChapter }; // server har bir yangi bobdan keyin shuni chaqiradi
};
