// tarjima.js — manhwa/manga tarjima funksiyasi. bot.js dan ulanadi: require("./tarjima")({...}).handle(update)
// Ish tartibi: sahifa -> Torii API (matn aniqlash + tozalash + tarjima) -> (ixtiyoriy) o'z fontlaringiz bilan yozish -> PDF.
const fs = require("fs"), os = require("os"), path = require("path"), crypto = require("crypto");

module.exports = function (X) {
  const { tg, say, esc, ADMINS, C, db, TOKEN, sharp, dl, mtGet, renderPdf, estScale, MT_ON, LIMIT, MAXBIG, memCap } = X; // X.access(uid): "admin" | "translator" | null; X.denied(uid); X.getPolicy(); X.setPolicy(who)
  const TORII = "https://api.toriitranslate.com/api/v2/upload", GROQ_URL = "https://api.groq.com/openai/v1";
  const PROV = { torii: "Torii", gemini: "Gemini", openrouter: "OpenRouter", groq: "Groq" };
  const MODEL0 = { torii: "gemini-3.1-flash-lite", gemini: "gemini-3.1-flash-lite", openrouter: "google/gemini-3.1-flash-lite", groq: "openai/gpt-oss-120b" };
  const TFONTS = [["WildWords", "wildwords"], ["KomikaJam", "komikajam"], ["BadComic", "badcomic"], ["Bangers", "bangers"], ["Shonen", "shonen"], ["NotoSans", "noto"]];
  const PROMPT0 = `You are a professional Manhwa, Manhua and Manga translator. Translate all visible text into natural, fluent Uzbek (Latin script).
- Translate meaning, tone, humor, emotion and each character's personality, not word-for-word. Use the surrounding panels and context. Never add, remove or invent information.
- Keep sound effects (SFX), noises and visual symbols unchanged.
- Keep names of characters, places, clans, organizations and titles consistent through the whole series. Use the established spelling, never change a name randomly, and follow the glossary strictly.
- Translate martial arts, cultivation, magic, skills, ranks and fantasy terms according to context, always with the same wording.
- System messages (RPG windows, status screens, quests, notifications, rewards, warnings, skills, attributes, levels, titles, items): translate fully and accurately. Keep numbers, statistics, symbols, percentages, ranks and formatting exactly as they are, use consistent terms, and never skip small system text.
- Use correct Uzbek Latin orthography (oʻ, gʻ, sh, ch, ng). No Cyrillic, no Russian words.
- Keep every line concise so it fits inside its speech bubble or window without overflowing.`;
  const DEF = () => ({ engine: "torii", keys: { torii: [], gemini: [], openrouter: [], groq: [] }, models: { ...MODEL0 }, font: "wildwords", own: true, prompt: PROMPT0, glossary: "", fmap: {}, type: "manhwa", opt: { stroke: true, bubbles: false, align: "auto", minfont: 6, reason: "none", fallback: false, merge: 5, marker: true } });

  // ---------- sozlamalar ----------
  const CFGS = new Map(); // har bir foydalanuvchining sozlamalari (kalitlar, model, prompt, fontlar) alohida va boshqalarga ko'rinmaydi
  async function cfg(uid) {
    if (CFGS.has(uid)) return CFGS.get(uid);
    let doc = await C.findOne({ _id: "tr:" + uid });
    if (!doc && ADMINS.has(String(uid))) doc = await C.findOne({ _id: "tr" }); // eski umumiy sozlama adminlarga o'tadi
    const d = DEF(), s = (doc || {}).v || {};
    for (const k of Object.keys(d)) if (s[k] !== undefined) d[k] = (d[k] && typeof d[k] == "object" && !Array.isArray(d[k])) ? { ...d[k], ...s[k] } : s[k];
    d.uid = uid; CFGS.set(uid, d); return d;
  }
  const saveCfg = uid => C.updateOne({ _id: "tr:" + uid }, { $set: { v: CFGS.get(uid) } }, { upsert: true });
  const mask = k => k.length <= 10 ? "••••" : k.slice(0, 4) + "…" + k.slice(-4);
  const rr = {}, pick = (c, p) => { const l = c.keys[p]; if (!l.length) return ""; rr[p] = ((rr[p] || 0) + 1) % l.length; return l[rr[p]]; };
  const glossJson = t => (t || "").split("\n").map(l => l.trim()).filter(Boolean).map(l => { const m = l.match(/^(.+?)\s*(?:=|:|—|->)\s*(.+)$/); return m ? { key: m[1].trim(), value: m[2].trim() } : null; }).filter(Boolean);

  // ---------- fontlar ----------
  const FDIR = path.join(os.tmpdir(), "trfonts"), FC = () => db.collection("trfonts"), fam = {};
  const NEED = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.,!?:;-()\"%+/&";
  const APOS = ["\u02BB", "\u2018", "'", "\u2019"];
  function analyze(buf, file) {
    const r = { file, family: file.replace(/\.[^.]+$/, ""), weight: 400, italic: false, ok: true, miss: "", apos: "'" };
    try {
      const fk = require("fontkit"); let f = fk.create(buf); if (f.fonts) f = f.fonts[0];
      r.family = f.familyName || r.family; r.weight = (f["OS/2"] && f["OS/2"].usWeightClass) || 400; r.italic = !!f.italicAngle || /italic|oblique/i.test(f.subfamilyName || "");
      r.miss = [...NEED].filter(c => !f.hasGlyphForCodePoint(c.codePointAt(0))).join(""); r.apos = APOS.find(c => f.hasGlyphForCodePoint(c.codePointAt(0))) || "";
      r.ok = !r.miss && !!r.apos;
    } catch (e) { r.err = e.message; }
    return r;
  }
  function roles(list) { // yuklangan fontlar ichidan rollar bo'yicha eng mosini tanlaydi
    const ok = list.filter(f => f.ok); if (!ok.length) return {};
    const has = (f, re) => re.test(f.family + " " + f.file), sc = (f, re) => has(f, re) ? 1 : 0;
    const best = (arr, fn) => arr.slice().sort((a, b) => fn(b) - fn(a))[0];
    const reg = ok.filter(f => !f.italic && f.weight <= 600), dialog = best(reg.length ? reg : ok, f => sc(f, /comic|wild|hand|toon|anime|manga|komika|bad|shonen|patrick|pangolin|itim|fredoka/i) * 3 - Math.abs(f.weight - 450) / 200 - sc(f, /mono|code/i) * 3);
    const shout = best(ok, f => f.weight / 100 + sc(f, /bold|black|heavy|impact|bangers|display|lilita|heroika/i) * 4 - (f.italic ? 1 : 0)), system = best(ok, f => sc(f, /sans|gothic|ui|tech|digital|mono|noto|pretendard|inter|roboto|dejavu/i) * 3 - sc(f, /comic|hand|script|brush/i) * 3 - Math.abs(f.weight - 450) / 300);
    const narr = best(ok, f => (f.italic ? 3 : 0) + sc(f, /italic|serif|script|pen|brush|hand|kalam/i) * 2 - Math.abs(f.weight - 400) / 300);
    return { dialog: dialog.file, shout: shout.file, system: system.file, narration: narr.file };
  }
  const fq = uid => ADMINS.has(String(uid)) ? { $or: [{ owner: uid }, { owner: { $exists: false } }] } : { owner: uid }; // admin eski (egasiz) fontlarni ham ko'radi
  async function loadFonts(uid) { // Mongo dagi fontlarni diskka yozib, canvas ga ulaydi
    const Canvas = require("canvas"); fs.mkdirSync(FDIR, { recursive: true });
    for (const d of await FC().find(fq(uid)).toArray()) {
      const buf = Buffer.isBuffer(d.data) ? d.data : d.data.buffer, h = crypto.createHash("sha1").update(buf).digest("hex").slice(0, 8), key = d._id;
      if (fam[key] && fam[key].h == h) continue;
      const p = path.join(FDIR, h + path.extname(key).toLowerCase()); if (!fs.existsSync(p)) fs.writeFileSync(p, buf);
      Canvas.registerFont(p, { family: "trf" + h }); fam[key] = { h, family: "trf" + h, apos: (d.meta && d.meta.apos) || "'" };
    }
  }
  async function refreshRoles(c, uid) { const l = (await FC().find(fq(uid), { projection: { data: 0 } }).toArray()).map(d => d.meta); c.fmap = roles(l); await saveCfg(uid); return l; }

  // ---------- mahalliy yozuv (o'z fontlaringiz bilan) ----------
  const wrapTxt = (ctx, text, w) => {
    const out = []; for (const para of String(text).split(/\n/)) {
      let line = ""; for (let wd of para.split(/\s+/).filter(Boolean)) {
        while (ctx.measureText(wd).width > w && wd.length > 1) { let i = wd.length - 1; while (i > 1 && ctx.measureText(wd.slice(0, i) + "-").width > w) i--; if (line) { out.push(line); line = ""; } out.push(wd.slice(0, i) + "-"); wd = wd.slice(i); }
        const t = line ? line + " " + wd : wd; if (ctx.measureText(t).width <= w || !line) line = t; else { out.push(line); line = wd; }
      } out.push(line);
    } return out;
  };
  function roleOf(t, med) {
    const s = String(t.text || ""), L = s.replace(/[^A-Za-zʻ‘’']/g, "");
    if (/\[|\]|\bLv\.?\s?\d|\d\s?%|\d+\s?\/\s?\d+|\b(HP|MP|EXP)\b/i.test(s)) return "system";
    if (L.length >= 3 && L == L.toUpperCase() && (/!/.test(s) || (parseFloat((t.font || "").match(/([\d.]+)px/) || [0, 0])[1] > med * 1.4))) return "shout";
    if (t.addFontBackground && t.addBackgroundColor) return "narration";
    return "dialog";
  }
  async function typeset(inpainted, texts, c, asPng) { // inpainted rasm ustiga tarjimani o'z fontingiz bilan yozadi -> JPEG
    const Canvas = require("canvas"); await loadFonts(c.uid);
    const img = await Canvas.loadImage(inpainted), cv = Canvas.createCanvas(img.width, img.height), ctx = cv.getContext("2d", { alpha: false });
    ctx.drawImage(img, 0, 0);
    const sizes = texts.map(t => parseFloat((t.font || "").match(/([\d.]+)px/)?.[1] || 0)).filter(Boolean).sort((a, b) => a - b), med = sizes[sizes.length >> 1] || 30;
    for (const t of texts) {
      const role = roleOf(t, med), file = c.fmap[role] || c.fmap.dialog, f = fam[file]; if (!f || !t.text) continue;
      const text = String(t.text).replace(/[\u02BB\u2018\u2019']/g, f.apos), w = Math.max(8, t.width * 0.96), h = Math.max(8, t.height * 0.96), start = parseFloat((t.font || "").match(/([\d.]+)px/)?.[1] || 30);
      let sz = Math.min(start, h), lines;
      for (; ; sz -= Math.max(1, Math.floor(sz * 0.06))) { ctx.font = `${sz}px "${f.family}"`; lines = wrapTxt(ctx, text, w); if ((lines.length * sz * 1.12 <= h && lines.every(l => ctx.measureText(l).width <= w)) || sz <= 8) break; }
      const lh = sz * 1.12, al = ["left", "right"].includes(t.textAlign) ? t.textAlign : "center", x0 = al == "left" ? -w / 2 : al == "right" ? w / 2 : 0;
      ctx.save(); ctx.translate(t.x, t.y); ctx.rotate(t.rotation != null ? t.rotation : (t.angle || 0) * Math.PI / 180); ctx.textBaseline = "middle"; ctx.textAlign = al; ctx.lineJoin = "round";
      lines.forEach((ln, i) => { const y = -(lines.length * lh) / 2 + lh / 2 + i * lh; if (c.opt.stroke && t.lineWidth > 0) { ctx.lineWidth = Math.max(1, Math.min(t.lineWidth, sz * 0.25)); ctx.strokeStyle = t.strokeColor || "#fff"; ctx.strokeText(ln, x0, y); } ctx.fillStyle = t.fillColor || "#000"; ctx.fillText(ln, x0, y); });
      ctx.restore();
    }
    return { buf: asPng ? cv.toBuffer("image/png", { compressionLevel: 3 }) : cv.toBuffer("image/jpeg", { quality: 0.9, chromaSubsampling: false }), w: cv.width, h: cv.height };
  }

  // ---------- manga: sahifalarni birlashtirib tarjima qilish (kredit tejash) ----------
  const MKH = 16, MKC = [255, 0, 255], WMAX = +process.env.TR_WMAX || 1600;
  const MERGE_PX = +process.env.MERGE_PX || Math.min(40e6, Math.max(6e6, ((memCap || 2e9) - 350 * 1048576) / 20)); // bitta so'rovdagi eng ko'p piksel (RAM ga qarab)
  const dimsOf = async src => { if (src && src.data && src.width) return [src.width, src.height]; const m = await sharp(src, { failOn: "none" }).metadata(); return m.orientation >= 5 ? [m.height, m.width] : [m.width, m.height]; };
  async function rgbOf(src, width) { // har qanday manbani RGB xom piksellarga aylantiradi (kerak bo'lsa eni bo'yicha o'lchaydi)
    const raw = !!(src && src.data && src.width); let s = raw ? sharp(src.data, { raw: { width: src.width, height: src.height, channels: src.channels } }) : sharp(src, { failOn: "none" }).rotate();
    if (width) s = s.resize({ width, kernel: "lanczos3" });
    const { data, info } = await s.flatten({ background: "#ffffff" }).toColourspace("srgb").raw().toBuffer({ resolveWithObject: true }); return { data, w: info.width, h: info.height };
  }
  const layoutOf = (items, mk) => { let y = 0; const L = { items: [], mk, H: 0 }; items.forEach((it, i) => { if (i && mk) y += MKH; L.items.push({ y, h: it.h, n: it.n }); y += it.h; }); L.H = y; return L; };
  async function buildPng(items, W, L) { // sahifalar orasiga pushti chiziq qo'yib, bitta uzun rasm yasaydi
    const raw = Buffer.alloc(W * L.H * 3, 255); items.forEach((it, i) => it.data.copy(raw, L.items[i].y * W * 3));
    if (L.mk) { const row = Buffer.alloc(W * 3); for (let x = 0; x < W; x++) { row[x * 3] = MKC[0]; row[x * 3 + 1] = MKC[1]; row[x * 3 + 2] = MKC[2]; } for (let i = 1; i < items.length; i++) for (let r = 0; r < MKH; r++) row.copy(raw, (L.items[i].y - MKH + r) * W * 3); }
    const sp = { raw: { width: W, height: L.H, channels: 3 }, limitInputPixels: false }; let buf = await sharp(raw, sp).png({ compressionLevel: 3 }).toBuffer(), mime = "image/png";
    if (buf.length > 45 * 1048576) { buf = await sharp(raw, sp).jpeg({ quality: 96, chromaSubsampling: "4:4:4" }).toBuffer(); mime = "image/jpeg"; }
    return { buf, mime };
  }
  async function cutPages(png, L, W) { // tarjima qilingan uzun rasmni chiziqlarga qarab sahifalarga qaytarib kesadi; ishonch bo'lmasa null
    const { data, info } = await sharp(png, { limitInputPixels: false }).flatten({ background: "#ffffff" }).toColourspace("srgb").raw().toBuffer({ resolveWithObject: true }), IW = info.width, ch = info.channels;
    const jpg = (y, h) => sharp(data, { raw: info }).extract({ left: 0, top: y, width: IW, height: h }).jpeg({ quality: 90, chromaSubsampling: "4:4:4" }).toBuffer().then(b => ({ buf: b, w: IW, h }));
    if (L.items.length == 1) return [await jpg(0, info.height)];
    const isMk = r => { let ok = 0, n = 0; for (let x = 0; x < IW; x += 4) { const o = (r * IW + x) * ch; n++; if (Math.abs(data[o] - MKC[0]) < 40 && data[o + 1] < 60 && Math.abs(data[o + 2] - MKC[2]) < 40) ok++; } return ok >= n * 0.97; };
    let ys = null; const k = IW / W, same = Math.abs(info.height / L.H - k) < 0.004;
    if (same) { // eni va bo'yi bir xil nisbatda o'zgargan (yoki o'zgarmagan): joylar ma'lum
      ys = L.items.map(it => ({ y: Math.round(it.y * k), h: Math.round(it.h * k) }));
      let good = true; for (let i = 1; i < ys.length && good; i++) { const a = ys[i - 1].y + ys[i - 1].h, b = ys[i].y; good = b - a >= 2 && (k === 1 ? isMk(a) && isMk(b - 1) && !isMk(a - 1) && !isMk(b) : isMk(a + 1) && isMk(b - 2) && !isMk(a - 2) && !isMk(b + 1)); } // chiziq aynan kutilgan joyda bo'lishi shart
      if (!good) ys = null; else if (k !== 1) ys = ys.map((p, i) => ({ y: p.y + (i ? 1 : 0), h: p.h - (i ? 1 : 0) - (i < ys.length - 1 ? 1 : 0) })); // o'lchami o'zgargan bo'lsa chekkadagi aralashgan piksellar kesib tashlanadi
    }
    if (!ys) { // chiziqlarni butun rasmdan qidiramiz
      const runs = []; let s0 = -1; for (let r = 0; r < info.height; r++) { const m = isMk(r); if (m && s0 < 0) s0 = r; if (!m && s0 >= 0) { runs.push([s0, r]); s0 = -1; } } if (s0 >= 0) runs.push([s0, info.height]);
      const good = runs.filter(([a, b]) => b - a >= MKH * k * 0.5); if (good.length != L.items.length - 1) return null;
      const h0 = Math.round(L.items[0].h * k), hl = Math.round(L.items[L.items.length - 1].h * k), y0 = Math.max(0, good[0][0] - h0);
      ys = [{ y: y0, h: good[0][0] - y0 }]; let prev = good[0][1]; for (let i = 1; i < good.length; i++) { ys.push({ y: prev, h: good[i][0] - prev }); prev = good[i][1]; } ys.push({ y: prev, h: Math.min(info.height - prev, hl) }); // yuqoridan/pastdan ortiqcha qo'shilgan qatorlar ham kesib tashlanadi
      if (ys.some(p => p.h < 8)) return null;
    }
    const out = []; for (const p of ys) out.push(await jpg(p.y, p.h)); return out;
  }

  // ---------- PDF (oqim bilan yoziladi, RAM to'lmaydi; juda katta bo'lsa qismlarga bo'linadi) ----------
  class PdfOut {
    constructor(dir, max) { this.dir = dir; this.max = max; this.files = []; this.cur = null; this.pages = 0; }
    _w(b) { b = Buffer.isBuffer(b) ? b : Buffer.from(b, "latin1"); fs.writeSync(this.cur.fd, b); this.cur.pos += b.length; }
    _open() { const f = path.join(this.dir, `part${this.files.length + 1}.pdf`); this.files.push(f); this.cur = { fd: fs.openSync(f, "w"), pos: 0, off: [], kids: [], n: 2 }; this._w(Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); }
    add(jpg, w, h) {
      if (this.cur && this.cur.kids.length && this.cur.pos + jpg.length > this.max) this._close();
      if (!this.cur) this._open();
      const c = this.cur, k = Math.min(1, 14000 / Math.max(w, h)), pw = (w * k).toFixed(2), ph = (h * k).toFixed(2), im = ++c.n, ct = ++c.n, pg = ++c.n;
      c.off[im] = c.pos; this._w(`${im} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`); this._w(jpg); this._w("\nendstream\nendobj\n");
      const cs = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`; c.off[ct] = c.pos; this._w(`${ct} 0 obj\n<< /Length ${cs.length} >>\nstream\n${cs}\nendstream\nendobj\n`);
      c.off[pg] = c.pos; this._w(`${pg} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${im} 0 R >> >> /Contents ${ct} 0 R >>\nendobj\n`);
      c.kids.push(pg); this.pages++;
    }
    _close() {
      const c = this.cur; c.off[1] = c.pos; this._w("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
      c.off[2] = c.pos; this._w(`2 0 obj\n<< /Type /Pages /Count ${c.kids.length} /Kids [${c.kids.map(x => x + " 0 R").join(" ")}] >>\nendobj\n`);
      const x = c.pos, N = c.n + 1; let t = `xref\n0 ${N}\n0000000000 65535 f \n`; for (let i = 1; i < N; i++) t += String(c.off[i]).padStart(10, "0") + " 00000 n \n";
      this._w(t + `trailer\n<< /Size ${N} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`); fs.closeSync(c.fd); this.cur = null;
    }
    finish() { if (this.cur) this._close(); return this.files; }
  }
  const toJpg = async (buf, q = 90) => { const { data, info } = await sharp(buf, { limitInputPixels: false }).flatten({ background: "#fff" }).toColourspace("srgb").jpeg({ quality: q, chromaSubsampling: "4:4:4" }).toBuffer({ resolveWithObject: true }); return { buf: data, w: info.width, h: info.height }; };

  // ---------- Torii ----------
  const fatal = m => Object.assign(Error(m), { fatal: true });
  async function torii(buf, mime, c, ctx) {
    const eng = c.engine, tk = pick(c, "torii"); if (!tk) throw fatal("Torii API kaliti kiritilmagan");
    const pk = eng == "torii" ? "" : pick(c, eng); if (eng != "torii" && !pk) throw fatal(`${PROV[eng]} API kaliti kiritilmagan`);
    const fd = new FormData(), o = c.opt, hd = { Authorization: "Bearer " + tk };
    fd.append("file", new Blob([buf], { type: mime }), "page." + (mime.split("/")[1] || "png").replace("jpeg", "jpg"));
    fd.append("target_lang", "uz"); if (c.models[eng]) fd.append("translator", c.models[eng]);
    fd.append("font", c.font); fd.append("text_align", o.align); fd.append("min_font_size", String(o.minfont)); fd.append("stroke_disabled", String(!o.stroke)); fd.append("bubbles_only", String(o.bubbles)); fd.append("reasoning_effort", o.reason);
    if (c.prompt) fd.append("custom_prompt", c.prompt.slice(0, 2000)); const gl = glossJson(c.glossary); if (gl.length) fd.append("glossary", JSON.stringify(gl).slice(0, 12000)); fd.append("context", ctx || "None");
    if (eng == "gemini") hd["x-byok-google"] = pk; else if (eng == "openrouter") hd["x-byok-openrouter"] = pk; else if (eng == "groq") { hd["x-byok-local"] = pk; hd["x-byok-local-url"] = GROQ_URL; }
    if (eng != "torii") hd["x-byok-fallback"] = String(o.fallback);
    const r = await fetch(TORII, { method: "POST", headers: hd, body: fd, signal: AbortSignal.timeout(300000) }), raw = await r.text();
    let j; try { j = JSON.parse(raw); } catch (e) { j = null; }
    if (!r.ok || !j || !j.image) { const msg = (j && (j.message || j.error || j.detail)) || raw.slice(0, 200) || "javob yo'q", e = Error(`Torii ${r.status}: ${msg}`); e.status = r.status; e.retry = +r.headers.get("retry-after") || 0; if (r.status == 401 || r.status == 403 || r.status == 402 || /credit|insufficient|balance/i.test(String(msg))) e.fatal = true; throw e; }
    const du = s => Buffer.from(String(s).split(",").pop(), "base64");
    const md = j.metadata || {}; return { image: du(j.image), inpainted: j.inpainted ? du(j.inpainted) : null, texts: j.text || [], context: j.context || ctx, credits: typeof md.credits_used == "number" ? md.credits_used : null, stack: md.stack_surcharge || 0 };
  }
  const sleep = ms => new Promise(r => setTimeout(r, process.env.TR_NOSLEEP ? 1 : ms));

  // ---------- ish (job) ----------
  const ST = new Map(); let CUR = null, BUSY = false; const Q = [];
  async function pump() { // serverda bir vaqtda faqat bitta tarjima ishlaydi (RAM uchun); qolganlari navbat bilan
    if (BUSY || !Q.length) return; BUSY = true; const { id, job } = Q.shift();
    try { await runJob(id, job); } catch (e) { console.error("pump:", e); } finally { BUSY = false; pump(); }
  }
  function enqueueJob(id, job) {
    ST.set(id, { kind: "run" }); C.updateOne({ _id: "trjob:" + id }, { $set: { files: job.files, type: job.type, from: job.from || 0, ctx: job.ctx || "None", at: Date.now() } }, { upsert: true }).catch(() => {});
    Q.push({ id, job }); if (BUSY || Q.length > 1) say(id, `⏳ Navbatda: ${Q.length + (BUSY ? 1 : 0)}-o'rin. Oldingi ish tugagach avtomatik boshlanadi.`); pump();
  }
  const bar = (a, b) => "█".repeat(Math.round(10 * a / Math.max(1, b))) + "░".repeat(10 - Math.round(10 * a / Math.max(1, b)));
  const safeName = s => String(s).replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  async function sendDoc(id, file, name, caption) {
    const fd = new FormData(); fd.append("chat_id", String(id)); fd.append("caption", caption); fd.append("parse_mode", "HTML");
    fd.append("document", new Blob([fs.readFileSync(file)], { type: "application/pdf" }), name);
    const r = await (await fetch(`https://api.telegram.org/bot${TOKEN}/sendDocument`, { method: "POST", body: fd, signal: AbortSignal.timeout(300000) })).json();
    if (!r.ok) throw Error(r.description || "sendDocument xatosi"); return r.result;
  }
  async function getFileTo(f, dest) {
    if (f.size > LIMIT) { if (!MT_ON) throw Error("katta fayl uchun TG_API_ID va TG_API_HASH kerak"); if (f.size > MAXBIG) throw Error(`fayl juda katta (${Math.round(f.size / 1048576)} MB)`); await mtGet({ mid: f.mid, size: f.size, name: f.name }, dest); }
    else fs.writeFileSync(dest, await dl(f.fid));
  }
  async function runJob(id, job) {
    const c = await cfg(id), dir = fs.mkdtempSync(path.join(os.tmpdir(), "tr-")), R = CUR = { id, cancel: false, noMerge: false, credits: 0, known: false, reqs: 0, pages: 0 }, jk = "trjob:" + id, manga = job.type == "manga";
    let ctx = job.ctx || "None", pm = null, lt = 0, bad = 0;
    const keep = from => C.updateOne({ _id: jk }, { $set: { files: job.files, type: job.type, from, ctx, at: Date.now() } }, { upsert: true }).catch(() => {}); // server qayta ishga tushsa davom etish uchun
    const upd = async (text, force) => { const t = Date.now(); if (!force && t - lt < 2500) return; lt = t; const kb = [[{ text: "⛔ To'xtatish", callback_data: "tr:stop" }]]; if (!pm) pm = (await tg("sendMessage", { chat_id: id, text, parse_mode: "HTML", reply_markup: { inline_keyboard: kb } }).catch(() => null)); else tg("editMessageText", { chat_id: id, message_id: pm.message_id, text, parse_mode: "HTML", reply_markup: { inline_keyboard: kb } }).catch(() => {}); };
    try {
      // fayllarni boblarga guruhlash: PDF = alohida bob, ketma-ket rasmlar = bitta bob
      const chs = []; for (const f of job.files) { if (f.kind == "img" && chs.length && chs[chs.length - 1].kind == "img") chs[chs.length - 1].items.push(f); else chs.push({ kind: f.kind, items: [f], name: f.name }); }
      let stop = null; await keep(job.from || 0);
      for (let ci = job.from || 0; ci < chs.length && !stop && !R.cancel; ci++) {
        const ch = chs[ci], base = safeName(ch.name.replace(/\.[^.]+$/, "")) || "tarjima", out = new PdfOut(dir, 45 * 1048576), fails = []; let done = 0, tr = 0, total = 0;
        const head = () => `🌐 <b>${esc(ch.name)}</b> (${ci + 1}/${chs.length}-bob)${manga ? " · 📚 manga" : ""}`, prog = () => upd(`${head()}\n${bar(done, total)} ${done}/${total || "?"}${fails.length ? ` · ⚠️ ${fails.length} xato` : ""}`);
        const account = res => { R.reqs++; if (res.credits != null) { R.credits += res.credits; R.known = true; } };
        const attempt = async (buf, mime) => { let res = null, err = null; for (let a = 0; a < 3 && !res; a++) { try { res = await torii(buf, mime, c, ctx); } catch (e) { err = e; if (e.fatal) break; await sleep(e.retry ? e.retry * 1000 : [2000, 6000, 12000][a]); } } return { res, err }; };
        const final = res => (c.own && res.inpainted && Object.keys(c.fmap).length);
        // --- manhwa: har bir uzun sahifa alohida ---
        const doPage = async (buf, mime, n) => {
          if (R.cancel || stop) return; const { res, err } = await attempt(buf, mime); let page;
          if (res) {
            bad = 0; tr++; ctx = res.context; account(res); R.pages++;
            try { page = final(res) ? await typeset(res.inpainted, res.texts, c) : await toJpg(res.image); }
            catch (e) { console.error("typeset:", e.message); page = await toJpg(res.image); }
            if (page.h > 32000 || !page.buf) page = await toJpg(res.image);
          } else {
            fails.push(n); bad++; if (err && err.fatal) stop = err.message; else if (bad >= 3) stop = "ketma-ket 3 ta sahifada xato: " + (err && err.message);
            page = await toJpg(buf); // tarjima bo'lmagan sahifa asl holida qoladi
          }
          out.add(page.buf, page.w, page.h); done++; await prog();
        };
        // --- manga: sahifalar birlashtiriladi, tarjimadan keyin chiziqlarga qarab kesiladi ---
        let W = 0, grp = [], grpPx = 0;
        const orig = async it => { const j = await sharp(it.data, { raw: { width: it.w, height: it.h, channels: 3 } }).jpeg({ quality: 92, chromaSubsampling: "4:4:4" }).toBuffer(); out.add(j, it.w, it.h); done++; };
        const runGroup = async (items, Wg) => {
          if (R.cancel || stop) return;
          const L = layoutOf(items, c.opt.marker !== false && items.length > 1), pk = await buildPng(items, Wg, L), { res, err } = await attempt(pk.buf, pk.mime);
          if (res) {
            bad = 0; ctx = res.context; account(res);
            if (items.length >= 3 && res.credits != null && res.credits > items.length * 0.8 && !R.noMerge) { R.noMerge = true; await say(id, `⚠️ Birlashtirish kredit tejamadi (${items.length} sahifa = ${res.credits} kredit${res.stack ? `, shundan ${res.stack} — «stack» qo'shimcha haqi` : ""}). Qolgan sahifalar alohida tarjima qilinadi.`); }
            let pages = null;
            try { const fin = final(res) ? (await typeset(res.inpainted, res.texts, c, true)).buf : res.image; pages = await cutPages(fin, L, Wg); } catch (e) { console.error("cut:", e.message); }
            if (pages && pages.length == items.length) { tr += items.length; R.pages += items.length; for (const p of pages) out.add(p.buf, p.w, p.h); done += items.length; await prog(); return; }
            console.error("kesib bo'lmadi, guruh bo'linadi");
          } else if (err && err.fatal) { stop = err.message; for (const it of items) { fails.push(it.n); await orig(it); } return; }
          if (items.length > 1) { const m = items.length >> 1; await runGroup(items.slice(0, m), Wg); await runGroup(items.slice(m), Wg); return; }
          fails.push(items[0].n); bad++; if (bad >= 3) stop = "ketma-ket 3 ta xato: " + (err && err.message); await orig(items[0]); await prog();
        };
        const flush = async () => { const g = grp; grp = []; grpPx = 0; if (g.length) await runGroup(g, W); };
        const feed = async (src, n) => {
          const [sw, sh] = await dimsOf(src); if (!W) W = Math.min(sw, WMAX);
          const spread = sw / sh > 1.1 || sh / sw > 3; // keng (yoyilma) yoki juda uzun sahifa birlashtirilmaydi
          const p = await rgbOf(src, spread ? Math.min(sw, WMAX * 2) : W); p.n = n;
          if (spread) { await flush(); await runGroup([p], p.w); return; }
          const maxP = R.noMerge || memCap < 700 * 1048576 ? 1 : Math.max(1, c.opt.merge || 5);
          if (grp.length && (grp.length >= maxP || grpPx + p.w * p.h > MERGE_PX)) await flush();
          grp.push(p); grpPx += p.w * p.h; if (grp.length >= maxP) await flush();
        };
        if (ch.kind == "pdf") {
          const pf = path.join(dir, "in.pdf"); await upd(`${head()}\n⬇️ Yuklab olinmoqda...`, true); await getFileTo(ch.items[0], pf);
          if (manga) { await renderPdf(pf, estScale(pf), async (src, n, tot) => { total = tot; await feed(src, n); }, { raw: true }); await flush(); }
          else await renderPdf(pf, estScale(pf), async (png, n, tot) => { total = tot; await doPage(png, "image/png", n); });
          fs.rmSync(pf, { force: true });
        } else {
          total = ch.items.length; let n = 0;
          for (const it of ch.items) { if (R.cancel || stop) break; n++; const p = path.join(dir, "img" + n); await getFileTo(it, p); const b = fs.readFileSync(p); fs.rmSync(p, { force: true });
            if (manga) await feed(b, n); else { const m = await sharp(b).metadata(); await doPage(b, "image/" + (m.format == "jpeg" ? "jpeg" : m.format == "webp" ? "webp" : "png"), n); } }
          if (manga) await flush();
        }
        const files = out.finish();
        if (out.pages && tr) {
          for (let i = 0; i < files.length; i++) {
            const nm = "Tr " + base + (files.length > 1 ? ` (${i + 1})` : "") + ".pdf";
            await sendDoc(id, files[i], nm, `✓ Tayor\n${esc(nm)}\n@AniManxwa - Tarjimoni`); fs.rmSync(files[i], { force: true });
          }
          if (fails.length) await say(id, `⚠️ «${esc(ch.name)}»: ${fails.length} ta sahifa tarjima qilinmadi (asl holida qoldi): ${fails.slice(0, 40).join(", ")}${fails.length > 40 ? "..." : ""}`);
        } else if (!stop) await say(id, `❌ «${esc(ch.name)}»: hech bir sahifa tarjima qilinmadi.`);
        pm = null; await keep(ci + 1);
      }
      const st = R.reqs ? `\n💳 ${R.pages} sahifa ${R.reqs} so'rovda${R.known ? `, sarf: <b>${+R.credits.toFixed(2)}</b> kredit` : ""}` : "";
      if (R.cancel) await say(id, "⛔ Tarjima to'xtatildi." + st);
      else if (stop) await say(id, `⛔ Tarjima to'xtadi: ${esc(stop)}\nSozlamalarni tekshiring: /tarjima_sozlash` + st);
      else await say(id, "✅ Hamma fayllar tarjima qilindi." + st);
    } catch (e) { console.error("tarjima job:", e); await say(id, "❌ Tarjima jarayonida xato: " + esc(e.message)); }
    finally { fs.rmSync(dir, { recursive: true, force: true }); CUR = null; ST.delete(id); if (!R.restarting) C.deleteOne({ _id: jk }).catch(() => {}); }
  }

  // ---------- menyular ----------
  async function show(id, mid, text, rows) {
    const body = { chat_id: id, text, parse_mode: "HTML", link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: rows } };
    if (mid) { try { return await tg("editMessageText", { ...body, message_id: mid }); } catch (e) { if (/not modified/i.test(e.message)) return; } }
    return tg("sendMessage", body);
  }
  const B = (t, d) => ({ text: t, callback_data: "tr:" + d }), back = [B("⬅️ Orqaga", "m")];
  async function mainMenu(id, mid) {
    const c = await cfg(id), n = p => c.keys[p].length, fl = Object.keys(c.fmap).length;
    const txt = `⚙️ <b>Tarjima sozlamalari</b>\n\n🔁 Tarjimon: <b>${PROV[c.engine]}</b> (<code>${esc(c.models[c.engine] || "—")}</code>)\n🔑 Kalitlar: Torii ${n("torii")} · Gemini ${n("gemini")} · OpenRouter ${n("openrouter")} · Groq ${n("groq")}\n🔤 Shrift: ${c.own && fl ? "mening fontlarim" : "Torii · " + esc(c.font)}\n📝 Prompt: ${c.prompt == PROMPT0 ? "standart" : "o'zgartirilgan"} · 📖 Lug'at: ${glossJson(c.glossary).length} ta`;
    return show(id, mid, txt, [[B("🔁 Tarjimon", "eng"), B("🔑 API kalitlar", "keys")], [B("🤖 Model", "model"), B("🔤 Fontlar", "font")], [B("📝 Prompt", "prompt"), B("📖 Lug'at", "gl")], [B("⚙️ Qo'shimcha", "opt"), B("💳 Torii balansi", "bal")], ...(ADMINS.has(String(id)) ? [[B("👥 Kim ishlata oladi: " + ((await X.getPolicy()) == "translators" ? "tarjimonlar + admin" : "faqat admin"), "pol")]] : []), [B("✖️ Yopish", "x")]]);
  }
  async function onCb(id, mid, d, lv) {
    const c = await cfg(id), [a, b, e] = d.split(":");
    if (a == "m") { ST.delete(id); return mainMenu(id, mid); }
    if (a == "x") { ST.delete(id); return tg("deleteMessage", { chat_id: id, message_id: mid }).catch(() => {}); }
    if (a == "pol") { if (!ADMINS.has(String(id))) return; await X.setPolicy((await X.getPolicy()) == "translators" ? "admin" : "translators"); return mainMenu(id, mid); }
    if (a == "stop") { if (CUR && CUR.id == id) CUR.cancel = true; else { const i = Q.findIndex(x => x.id == id); if (i >= 0) { Q.splice(i, 1); ST.delete(id); C.deleteOne({ _id: "trjob:" + id }).catch(() => {}); return say(id, "⛔ Navbatdan olib tashlandi."); } } return; }
    if (a == "go") { const s = ST.get(id); if (!s || s.kind != "collect") return; if (!s.files.length) return say(id, "Avval fayl yuboring."); const job = { files: s.files, type: s.type }; say(id, `🚀 Qabul qilindi: ${job.files.length} ta fayl.`); return enqueueJob(id, job); }
    if (a == "type") { const s = ST.get(id); if (!s || s.kind != "collect" || !["manga", "manhwa"].includes(b)) return; s.type = b; c.type = b; await saveCfg(id); return show(id, mid, collectText(s, c), collectKb(s)); }
    if (a == "clr") { const s = ST.get(id); if (s && s.kind == "collect") s.files = []; return say(id, "🗑 Ro'yxat tozalandi. Fayl yuboring."); }
    if (a == "eng") {
      if (b) { c.engine = b; await saveCfg(id); return mainMenu(id, mid); }
      return show(id, mid, "🔁 <b>Tarjimonni tanlang</b>\n\nMatn aniqlash, tozalash va yozishni har doim <b>Torii</b> bajaradi (Torii kaliti shart). Tarjimani esa tanlangan model qiladi: Gemini, OpenRouter yoki Groq kalitingiz bo'lsa, Torii kreditidan tejaysiz (rasmiga 1 kredit).", [Object.keys(PROV).slice(0, 2).map(p => B((c.engine == p ? "✅ " : "") + PROV[p], "eng:" + p)), Object.keys(PROV).slice(2).map(p => B((c.engine == p ? "✅ " : "") + PROV[p], "eng:" + p)), back]);
    }
    if (a == "keys") {
      if (!b) return show(id, mid, "🔑 <b>API kalitlar</b>\nQaysi xizmat kaliti?", [Object.keys(PROV).slice(0, 2).map(p => B(`${PROV[p]} (${c.keys[p].length})`, "keys:" + p)), Object.keys(PROV).slice(2).map(p => B(`${PROV[p]} (${c.keys[p].length})`, "keys:" + p)), back]);
      const l = c.keys[b].map((k, i) => `${i + 1}. <code>${esc(mask(k))}</code>`).join("\n") || "hali yo'q";
      return show(id, mid, `🔑 <b>${PROV[b]} kalitlari</b>\n${l}\n\nBir nechta kalit qo'shsangiz, navbat bilan ishlatiladi.`, [[B("➕ Kalit qo'shish", "ka:" + b)], ...c.keys[b].map((k, i) => [B(`🗑 ${i + 1}-kalitni o'chirish`, "kd:" + b + ":" + i)]), [B("⬅️ Orqaga", "keys")]]);
    }
    if (a == "ka") { ST.set(id, { kind: "key", p: b, mid }); return say(id, `🔑 ${PROV[b]} API kalitini yuboring (xabar xavfsizlik uchun avtomatik o'chiriladi).`); }
    if (a == "kd") { c.keys[b].splice(+e, 1); await saveCfg(id); return onCb(id, mid, "keys:" + b); }
    if (a == "model") {
      if (b && !e) { ST.set(id, { kind: "model", p: b, mid }); return say(id, `🤖 ${PROV[b]} uchun model nomini yuboring.\nHozirgi: <code>${esc(c.models[b] || "—")}</code>\nStandart: <code>${esc(MODEL0[b])}</code>\n(Torii modellari ro'yxati: toriitranslate.com/api → Translate → Translator)`); }
      return show(id, mid, "🤖 <b>Model</b>\nQaysi xizmat modelini o'zgartirasiz?\n\n" + Object.keys(PROV).map(p => `${PROV[p]}: <code>${esc(c.models[p])}</code>`).join("\n"), [Object.keys(PROV).slice(0, 2).map(p => B(PROV[p], "model:" + p)), Object.keys(PROV).slice(2).map(p => B(PROV[p], "model:" + p)), back]);
    }
    if (a == "prompt") {
      if (b == "set") { ST.set(id, { kind: "prompt", mid }); return say(id, "📝 Yangi promptni yuboring (eng ko'pi bilan 2000 belgi, inglizcha yozgan ma'qul)."); }
      if (b == "def") { c.prompt = PROMPT0; await saveCfg(id); return onCb(id, mid, "prompt"); }
      return show(id, mid, `📝 <b>Tarjima prompti</b> (${c.prompt.length}/2000)\n\n<pre>${esc(c.prompt.slice(0, 900))}${c.prompt.length > 900 ? "…" : ""}</pre>\nTozalash va yozuv joylashtirishni Torii o'zi qiladi, shuning uchun prompt faqat tarjima uchun.`, [[B("✏️ O'zgartirish", "prompt:set"), B("♻️ Standart", "prompt:def")], back]);
    }
    if (a == "gl") {
      if (b == "set") { ST.set(id, { kind: "gl", mid }); return say(id, "📖 Lug'atni yuboring, har qatorda bittadan:\n<code>Remina = Remina, qiz, qahramon</code>\n<code>霊石 = Ruh toshi</code>"); }
      if (b == "clr") { c.glossary = ""; await saveCfg(id); return onCb(id, mid, "gl"); }
      return show(id, mid, `📖 <b>Lug'at</b> (${glossJson(c.glossary).length} ta)\n\n<pre>${esc(c.glossary.slice(0, 800)) || "bo'sh"}</pre>\nIsmlar va atamalar barcha sahifalarda bir xil tarjima qilinadi.`, [[B("✏️ Yozish", "gl:set"), B("🗑 Tozalash", "gl:clr")], back]);
    }
    if (a == "opt") {
      const o = c.opt, cyc = (k, arr) => { o[k] = arr[(arr.indexOf(o[k]) + 1) % arr.length]; };
      if (b == "stroke") o.stroke = !o.stroke; if (b == "bub") o.bubbles = !o.bubbles; if (b == "al") cyc("align", ["auto", "left", "center", "right"]); if (b == "mf") cyc("minfont", [6, 10, 14, 18]); if (b == "re") cyc("reason", ["none", "low", "medium", "high"]); if (b == "fb") o.fallback = !o.fallback; if (b == "mg") cyc("merge", [3, 5, 8, 12, 18]); if (b == "mk") o.marker = !o.marker;
      if (b) await saveCfg(id);
      const on = v => v ? "✅" : "❌";
      return show(id, mid, "⚙️ <b>Qo'shimcha sozlamalar</b>\n\n• Kontur: matn atrofidagi ramka\n• Faqat pufaklar: ✅ bo'lsa SFX va fon yozuvlari tegilmaydi (lekin tizim oynalari ham o'tib ketishi mumkin)\n• Fikrlash: murakkab sahifalar uchun (kreditni ko'proq sarflaydi)\n• Zaxira: kalitingiz xato bersa Torii modeli tarjima qiladi (kredit ketadi)\n• Birlashtirish (faqat manga): bir so'rovga nechta sahifa. Ajratuvchi chiziq kesish aniqligini oshiradi", [[B(`${on(o.stroke)} Kontur`, "opt:stroke"), B(`${on(o.bubbles)} Faqat pufaklar`, "opt:bub")], [B("📚 Birlashtirish: " + o.merge + " sahifa", "opt:mg"), B(`${on(o.marker)} Ajratuvchi chiziq`, "opt:mk")], [B("↔️ Tekislash: " + o.align, "opt:al"), B("🔡 Min. o'lcham: " + o.minfont, "opt:mf")], [B("🧠 Fikrlash: " + o.reason, "opt:re"), B(`${on(o.fallback)} Zaxira`, "opt:fb")], back]);
    }
    if (a == "bal") {
      const k = pick(c, "torii"); if (!k) return say(id, "Avval Torii kalitini kiriting.");
      const r = await fetch("https://api.toriitranslate.com/api/credits", { headers: { Authorization: "Bearer " + k } }).catch(() => null), j = r && await r.json().catch(() => null);
      return say(id, j && j.credits !== undefined ? `💳 Torii balansi: <b>${j.credits}</b> kredit` : "Balansni olib bo'lmadi. Kalitni tekshiring.");
    }
    if (a == "font") {
      if (b == "add") { ST.set(id, { kind: "font", mid }); return say(id, "🔤 Font fayllarini (.ttf yoki .otf) hujjat sifatida yuboring. Bir nechta yuborsangiz bo'ladi. Tugagach «⬅️ Orqaga» ni bosing.\n\nEslatma: font lotin harflarini va oʻ gʻ belgilarini qo'llashi kerak."); }
      if (b == "own") { c.own = !c.own; await saveCfg(id); return onCb(id, mid, "font"); }
      if (b == "del") { const l = await FC().find(fq(id), { projection: { data: 0 } }).toArray(); const f = l[+e]; if (f) { await FC().deleteOne({ _id: f._id }); await refreshRoles(c, id); } return onCb(id, mid, "font"); }
      if (b == "re") { await refreshRoles(c, id); return onCb(id, mid, "font"); }
      if (b == "t") { const f = TFONTS[+e]; if (f) { c.font = f[1]; await saveCfg(id); } return onCb(id, mid, "font"); }
      const l = (await FC().find(fq(id), { projection: { data: 0 } }).toArray()).map(d => d.meta), nm = f => f ? esc(f.replace(/^\d+:/, "").replace(/\.[^.]+$/, "")) : "—", fm = c.fmap;
      const lines = l.map((f, i) => `${i + 1}. ${esc(f.family)} (${f.weight}${f.italic ? ", italic" : ""}) ${f.ok ? "✅" : "⚠️ " + (f.err ? "o'qib bo'lmadi" : f.miss ? "yetishmaydi: " + esc(f.miss.slice(0, 12)) : "oʻ/gʻ belgisi yo'q")}`).join("\n") || "hali font yuklanmagan";
      const txt = `🔤 <b>Fontlar</b>\n\n${lines}\n\nBot tanlagan variantlar:\n💬 Suhbat: <b>${nm(fm.dialog)}</b>\n📢 Qichqiriq: <b>${nm(fm.shout)}</b>\n🖥 Tizim oynasi: <b>${nm(fm.system)}</b>\n💭 Ichki ovoz/rivoyat: <b>${nm(fm.narration)}</b>\n\nMening fontlarim: ${c.own ? "✅ yoqilgan" : "❌ o'chiq"} (o'chiq bo'lsa Torii shrifti: <b>${esc(c.font)}</b>)`;
      return show(id, mid, txt, [[B("➕ Font yuklash", "font:add"), B("🔄 Qayta tanlash", "font:re")], [B((c.own ? "✅" : "❌") + " Mening fontlarim", "font:own")], ...l.map((f, i) => [B(`🗑 ${i + 1}. ${f.family.slice(0, 24)}`, "font:del:" + i)]), TFONTS.map((f, i) => B((c.font == f[1] ? "✅ " : "") + f[0], "font:t:" + i)).slice(0, 3), TFONTS.map((f, i) => B((c.font == f[1] ? "✅ " : "") + f[0], "font:t:" + i)).slice(3), back]);
    }
  }

  // ---------- kirish nuqtasi ----------
  const collectText = (s, c) => `🌐 <b>Tarjima</b> · ${PROV[c.engine]}\nTuri: <b>${s.type == "manga" ? "📚 Manga" : "📜 Manhwa/Manhua"}</b> — ${s.type == "manga" ? `sahifalar ${c.opt.merge} tagacha birlashtirib tarjima qilinadi (kredit tejaladi), keyin o'z joyiga kesiladi` : "uzun sahifalar alohida tarjima qilinadi"}.\n\nPDF yoki rasmlarni (JPG, PNG, WEBP) yuboring. Har bir PDF alohida bob bo'ladi, ketma-ket rasmlar esa bitta bob.\nTayyor bo'lgach «▶️ Boshlash» ni bosing.`;
  const collectKb = s => [[B((s.type == "manga" ? "✅ " : "") + "📚 Manga", "type:manga"), B((s.type == "manhwa" ? "✅ " : "") + "📜 Manhwa", "type:manhwa")], [B("▶️ Boshlash", "go"), B("🗑 Tozalash", "clr")], [B("✖️ Bekor qilish", "x")]];
  async function startCollect(id) {
    const c = await cfg(id); if (!c.keys.torii.length) return say(id, "Avval Torii API kalitini kiriting: /tarjima_sozlash → API kalitlar");
    if (c.engine != "torii" && !c.keys[c.engine].length) return say(id, `${PROV[c.engine]} kaliti yo'q. /tarjima_sozlash orqali kiriting yoki tarjimonni almashtiring.`);
    const s = { kind: "collect", files: [], type: c.type || "manhwa" }; ST.set(id, s);
    return tg("sendMessage", { chat_id: id, text: collectText(s, c), parse_mode: "HTML", reply_markup: { inline_keyboard: collectKb(s) } });
  }
  async function handle(u) {
    const q = u.callback_query;
    if (q) {
      if (!/^tr:/.test(q.data || "")) return false;
      tg("answerCallbackQuery", { callback_query_id: q.id }).catch(() => {});
      const id = q.message && q.message.chat.id; if (!id) return true; const lv = await X.access(q.from.id); if (!lv) return true;
      await onCb(id, q.message.message_id, q.data.slice(3), lv).catch(e => (console.error("tr cb:", e), say(id, "Xato: " + esc(e.message)))); return true;
    }
    const m = u.message; if (!m || m.chat.type !== "private" || !m.from) return false;
    const id = m.chat.id, text = (m.text || "").trim(), st = ST.get(id), lv = await X.access(m.from.id);
    if (!lv) { if (/^\/tarjima(_sozlash)?(@\w+)?\s*$/i.test(text)) { await say(id, await X.denied(m.from.id)); return true; } return false; }
    if (/^\/tarjima_sozlash/i.test(text)) { ST.delete(id); await mainMenu(id); return true; }
    if (/^\/tarjima(@\w+)?\s*$/i.test(text)) { await startCollect(id); return true; }
    if (/^\/(start|cancel|xabar|menyu|menu|yuklash|yordam|help)\b/i.test(text)) { if (st && st.kind != "run") ST.delete(id); return false; } // boshqa jarayon boshlanganda tarjima uchun fayl yig'ish to'xtatiladi
    if (!st) return false;
    if (text.startsWith("/")) { if (st.kind != "collect" && st.kind != "run") ST.delete(id); return false; } // boshqa buyruqlar asosiy botga o'tadi
    const c = await cfg(id);
    if (st.kind == "run") { if (m.document || m.photo) { await say(id, "Tarjima ketmoqda, tugashini kuting."); return true; } return false; }
    if (st.kind == "collect") {
      const d = m.document, isPdf = d && (/pdf/i.test(d.mime_type || "") || /\.pdf$/i.test(d.file_name || "")), isImg = m.photo || (d && (/^image\//i.test(d.mime_type || "") || /\.(jpe?g|png|webp)$/i.test(d.file_name || "")));
      if (!isPdf && !isImg) { if (m.document || m.photo) await say(id, "Faqat PDF yoki JPG/PNG/WEBP yuboring."); else if (text) await say(id, "Fayl yuboring yoki «▶️ Boshlash» ni bosing."); return true; }
      const p = m.photo ? m.photo[m.photo.length - 1] : d, name = m.photo ? `rasm ${st.files.length + 1}.jpg` : (d.file_name || "fayl");
      st.files.push({ kind: isPdf ? "pdf" : "img", fid: p.file_id, mid: m.message_id, size: p.file_size || 0, name }); await say(id, `✅ Qo'shildi (${st.files.length}): ${esc(name)}`); return true;
    }
    if (st.kind == "font") {
      const d = m.document; if (!d) return !!text ? (await say(id, "Font faylini (.ttf/.otf) hujjat qilib yuboring."), true) : false;
      if (!/\.(ttf|otf)$/i.test(d.file_name || "")) { await say(id, "Faqat .ttf yoki .otf font qabul qilinadi."); return true; }
      const adm = ADMINS.has(String(id)), maxMb = adm ? 8 : 3, maxN = adm ? 12 : 3;
      if ((d.file_size || 0) > maxMb * 1048576) { await say(id, `Font ${maxMb} MB dan kichik bo'lishi kerak.`); return true; }
      if (await FC().countDocuments(fq(id)) >= maxN) { await say(id, `Fontlar soni ${maxN} tadan oshmasin. Avval keraksizini o'chiring.`); return true; }
      const buf = await dl(d.file_id), meta = analyze(buf, d.file_name), fid = id + ":" + d.file_name; meta.file = fid;
      await FC().replaceOne({ _id: fid }, { _id: fid, owner: id, data: buf, meta }, { upsert: true }); await refreshRoles(c, id);
      const fm = c.fmap, nm = f => f ? esc(f.replace(/^\d+:/, "").replace(/\.[^.]+$/, "")) : "—";
      await say(id, `${meta.ok ? "✅" : "⚠️"} <b>${esc(meta.family)}</b> qo'shildi${meta.ok ? "" : meta.err ? " (o'qib bo'lmadi)" : meta.miss ? ` — yetishmaydigan belgilar: <code>${esc(meta.miss.slice(0, 20))}</code>` : " — oʻ/gʻ uchun belgi topilmadi"}\n\n💬 Suhbat: <b>${nm(fm.dialog)}</b>\n📢 Qichqiriq: <b>${nm(fm.shout)}</b>\n🖥 Tizim: <b>${nm(fm.system)}</b>\n💭 Rivoyat: <b>${nm(fm.narration)}</b>`, [[B("⬅️ Fontlar", "font")]]); return true;
    }
    if (!text) return false;
    if (st.kind == "key") {
      tg("deleteMessage", { chat_id: id, message_id: m.message_id }).catch(() => {});
      const k = text.replace(/\s+/g, ""); if (k.length < 8) { await say(id, "Kalit juda qisqa. Qaytadan yuboring."); return true; }
      if (!c.keys[st.p].includes(k)) c.keys[st.p].push(k); await saveCfg(id); ST.delete(id); await say(id, `✅ ${PROV[st.p]} kaliti qo'shildi: <code>${esc(mask(k))}</code>`); await onCb(id, null, "keys:" + st.p); return true;
    }
    if (st.kind == "model") { c.models[st.p] = text.slice(0, 120); await saveCfg(id); ST.delete(id); await say(id, `✅ ${PROV[st.p]} modeli: <code>${esc(c.models[st.p])}</code>`); await onCb(id, null, "model"); return true; }
    if (st.kind == "prompt") { if (text.length > 2000) { await say(id, `Prompt ${text.length} belgi, 2000 dan oshmasin.`); return true; } c.prompt = text; await saveCfg(id); ST.delete(id); await say(id, "✅ Prompt yangilandi."); await onCb(id, null, "prompt"); return true; }
    if (st.kind == "gl") { c.glossary = text.slice(0, 8000); await saveCfg(id); ST.delete(id); await say(id, `✅ Lug'at saqlandi: ${glossJson(c.glossary).length} ta yozuv.`); await onCb(id, null, "gl"); return true; }
    return false;
  }
  async function restoreJobs() {
    for (const d of (await C.find({ _id: { $regex: "^trjob:" } }).toArray()).sort((x, y) => (x.at || 0) - (y.at || 0))) {
      const id = Number(d._id.slice(6)); if (ST.has(id) || Q.some(x => x.id == id) || (CUR && CUR.id == id)) continue;
      ST.set(id, { kind: "run" }); say(id, "♻️ Server yangilandi. Tarjima to'xtagan joyidan davom ettiriladi (tugallanmagan bob boshidan qayta boshlanadi)."); Q.push({ id, job: { files: d.files, from: d.from || 0, ctx: d.ctx, type: d.type } });
    }
    pump();
  }
  setTimeout(() => restoreJobs().catch(e => console.error("restoreJobs:", e.message)), +process.env.RESTORE_DELAY_MS || 25000);
  return { handle, menu: id => mainMenu(id), _t: { PdfOut, analyze, roles, typeset, glossJson, torii, cfg } };
};
