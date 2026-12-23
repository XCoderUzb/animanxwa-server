// tarjima.js — manhwa/manga tarjima funksiyasi. bot.js dan ulanadi: require("./tarjima")({...}).handle(update)
// Ish tartibi: sahifa -> Torii API (matn aniqlash + tozalash + tarjima) -> (ixtiyoriy) o'z fontlaringiz bilan yozish -> PDF.
const fs = require("fs"), os = require("os"), path = require("path"), crypto = require("crypto");

module.exports = function (X) {
  const { tg, say, esc, ADMINS, C, db, TOKEN, sharp, dl, mtGet, renderPdf, estScale, MT_ON, LIMIT, MAXBIG } = X;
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
  const DEF = () => ({ engine: "torii", keys: { torii: [], gemini: [], openrouter: [], groq: [] }, models: { ...MODEL0 }, font: "wildwords", own: true, prompt: PROMPT0, glossary: "", fmap: {}, opt: { stroke: true, bubbles: false, align: "auto", minfont: 6, reason: "none", fallback: false } });

  // ---------- sozlamalar ----------
  let CFG = null;
  async function cfg() {
    if (CFG) return CFG;
    const d = DEF(), s = ((await C.findOne({ _id: "tr" })) || {}).v || {};
    for (const k of Object.keys(d)) if (s[k] !== undefined) d[k] = (d[k] && typeof d[k] == "object" && !Array.isArray(d[k])) ? { ...d[k], ...s[k] } : s[k];
    return CFG = d;
  }
  const saveCfg = () => C.updateOne({ _id: "tr" }, { $set: { v: CFG } }, { upsert: true });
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
  async function loadFonts() { // Mongo dagi fontlarni diskka yozib, canvas ga ulaydi
    const Canvas = require("canvas"); fs.mkdirSync(FDIR, { recursive: true });
    for (const d of await FC().find({}).toArray()) {
      const buf = Buffer.isBuffer(d.data) ? d.data : d.data.buffer, h = crypto.createHash("sha1").update(buf).digest("hex").slice(0, 8), key = d._id;
      if (fam[key] && fam[key].h == h) continue;
      const p = path.join(FDIR, h + path.extname(key).toLowerCase()); if (!fs.existsSync(p)) fs.writeFileSync(p, buf);
      Canvas.registerFont(p, { family: "trf" + h }); fam[key] = { h, family: "trf" + h, apos: (d.meta && d.meta.apos) || "'" };
    }
  }
  async function refreshRoles(c) { const l = (await FC().find({}, { projection: { data: 0 } }).toArray()).map(d => d.meta); c.fmap = roles(l); await saveCfg(); return l; }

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
  async function typeset(inpainted, texts, c) { // inpainted rasm ustiga tarjimani o'z fontingiz bilan yozadi -> JPEG
    const Canvas = require("canvas"); await loadFonts();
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
    return { buf: cv.toBuffer("image/jpeg", { quality: 0.9, chromaSubsampling: false }), w: cv.width, h: cv.height };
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
    return { image: du(j.image), inpainted: j.inpainted ? du(j.inpainted) : null, texts: j.text || [], context: j.context || ctx };
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // ---------- ish (job) ----------
  const ST = new Map(); let RUN = null;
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
    const c = await cfg(), dir = fs.mkdtempSync(path.join(os.tmpdir(), "tr-")), R = RUN = { cancel: false }, jk = "trjob:" + id; let ctx = job.ctx || "None", pm = null, lt = 0, bad = 0;
    const keep = (from) => C.updateOne({ _id: jk }, { $set: { files: job.files, from, ctx, at: Date.now() } }, { upsert: true }).catch(() => {}); // server qayta ishga tushsa davom etish uchun
    const upd = async (text, force) => { const t = Date.now(); if (!force && t - lt < 2500) return; lt = t; const kb = [[{ text: "⛔ To'xtatish", callback_data: "tr:stop" }]]; if (!pm) pm = (await tg("sendMessage", { chat_id: id, text, parse_mode: "HTML", reply_markup: { inline_keyboard: kb } }).catch(() => null)); else tg("editMessageText", { chat_id: id, message_id: pm.message_id, text, parse_mode: "HTML", reply_markup: { inline_keyboard: kb } }).catch(() => {}); };
    try {
      // fayllarni boblarga guruhlash: PDF = alohida bob, ketma-ket rasmlar = bitta bob
      const chs = []; for (const f of job.files) { if (f.kind == "img" && chs.length && chs[chs.length - 1].kind == "img") chs[chs.length - 1].items.push(f); else chs.push({ kind: f.kind, items: [f], name: f.name }); }
      let stop = null; await keep(job.from || 0);
      for (let ci = job.from || 0; ci < chs.length && !stop && !R.cancel; ci++) {
        const ch = chs[ci], base = safeName(ch.name.replace(/\.[^.]+$/, "")) || "tarjima", out = new PdfOut(dir, 45 * 1048576), fails = []; let done = 0, tr = 0, total = 0;
        const head = () => `🌐 <b>${esc(ch.name)}</b> (${ci + 1}/${chs.length}-bob)`;
        const doPage = async (buf, mime, n) => {
          if (R.cancel || stop) return; let res = null, err = null;
          for (let a = 0; a < 3 && !res; a++) {
            try { res = await torii(buf, mime, c, ctx); }
            catch (e) { err = e; if (e.fatal) break; await sleep(e.retry ? e.retry * 1000 : [2000, 6000, 12000][a]); }
          }
          let page;
          if (res) {
            bad = 0; tr++; ctx = res.context;
            try { page = (c.own && res.inpainted && Object.keys(c.fmap).length) ? await typeset(res.inpainted, res.texts, c) : await toJpg(res.image); }
            catch (e) { console.error("typeset:", e.message); page = await toJpg(res.image); }
            if (page.h > 32000 || !page.buf) page = await toJpg(res.image);
          } else {
            fails.push(n); bad++; if (err && err.fatal) stop = err.message; else if (bad >= 3) stop = "ketma-ket 3 ta sahifada xato: " + (err && err.message);
            page = await toJpg(buf); // tarjima bo'lmagan sahifa asl holida qoladi
          }
          out.add(page.buf, page.w, page.h); done++;
          await upd(`${head()}\n${bar(done, total)} ${done}/${total || "?"}${fails.length ? ` · ⚠️ ${fails.length} xato` : ""}`);
        };
        if (ch.kind == "pdf") {
          const pf = path.join(dir, "in.pdf"); await upd(`${head()}\n⬇️ Yuklab olinmoqda...`, true); await getFileTo(ch.items[0], pf);
          await renderPdf(pf, estScale(pf), async (png, n, tot) => { total = tot; await doPage(png, "image/png", n); }); fs.rmSync(pf, { force: true });
        } else {
          total = ch.items.length; let n = 0;
          for (const it of ch.items) { if (R.cancel || stop) break; n++; const p = path.join(dir, "img" + n); await getFileTo(it, p); const b = fs.readFileSync(p); fs.rmSync(p, { force: true }); const m = await sharp(b).metadata(); await doPage(b, "image/" + (m.format == "jpeg" ? "jpeg" : m.format == "webp" ? "webp" : "png"), n); }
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
      if (R.cancel) await say(id, "⛔ Tarjima to'xtatildi.");
      else if (stop) await say(id, `⛔ Tarjima to'xtadi: ${esc(stop)}\nSozlamalarni tekshiring: /tarjima_sozlash`);
      else await say(id, "✅ Hamma fayllar tarjima qilindi.");
    } catch (e) { console.error("tarjima job:", e); await say(id, "❌ Tarjima jarayonida xato: " + esc(e.message)); }
    finally { fs.rmSync(dir, { recursive: true, force: true }); RUN = null; ST.delete(id); if (!R.restarting) C.deleteOne({ _id: jk }).catch(() => {}); }
  }

  // ---------- menyular ----------
  async function show(id, mid, text, rows) {
    const body = { chat_id: id, text, parse_mode: "HTML", link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: rows } };
    if (mid) { try { return await tg("editMessageText", { ...body, message_id: mid }); } catch (e) { if (/not modified/i.test(e.message)) return; } }
    return tg("sendMessage", body);
  }
  const B = (t, d) => ({ text: t, callback_data: "tr:" + d }), back = [B("⬅️ Orqaga", "m")];
  async function mainMenu(id, mid) {
    const c = await cfg(), n = p => c.keys[p].length, fl = Object.keys(c.fmap).length;
    const txt = `⚙️ <b>Tarjima sozlamalari</b>\n\n🔁 Tarjimon: <b>${PROV[c.engine]}</b> (<code>${esc(c.models[c.engine] || "—")}</code>)\n🔑 Kalitlar: Torii ${n("torii")} · Gemini ${n("gemini")} · OpenRouter ${n("openrouter")} · Groq ${n("groq")}\n🔤 Shrift: ${c.own && fl ? "mening fontlarim" : "Torii · " + esc(c.font)}\n📝 Prompt: ${c.prompt == PROMPT0 ? "standart" : "o'zgartirilgan"} · 📖 Lug'at: ${glossJson(c.glossary).length} ta`;
    return show(id, mid, txt, [[B("🔁 Tarjimon", "eng"), B("🔑 API kalitlar", "keys")], [B("🤖 Model", "model"), B("🔤 Fontlar", "font")], [B("📝 Prompt", "prompt"), B("📖 Lug'at", "gl")], [B("⚙️ Qo'shimcha", "opt"), B("💳 Torii balansi", "bal")], [B("✖️ Yopish", "x")]]);
  }
  async function onCb(id, mid, d) {
    const c = await cfg(), [a, b, e] = d.split(":");
    if (a == "m") { ST.delete(id); return mainMenu(id, mid); }
    if (a == "x") { ST.delete(id); return tg("deleteMessage", { chat_id: id, message_id: mid }).catch(() => {}); }
    if (a == "stop") { if (RUN) RUN.cancel = true; return; }
    if (a == "go") { const s = ST.get(id); if (!s || s.kind != "collect") return; if (!s.files.length) return say(id, "Avval fayl yuboring."); if (RUN) return say(id, "Boshqa tarjima ketmoqda, kuting."); const job = { files: s.files }; ST.set(id, { kind: "run" }); say(id, `🚀 Boshlandi: ${job.files.length} ta fayl.`); return runJob(id, job); }
    if (a == "clr") { const s = ST.get(id); if (s && s.kind == "collect") s.files = []; return say(id, "🗑 Ro'yxat tozalandi. Fayl yuboring."); }
    if (a == "eng") {
      if (b) { c.engine = b; await saveCfg(); return mainMenu(id, mid); }
      return show(id, mid, "🔁 <b>Tarjimonni tanlang</b>\n\nMatn aniqlash, tozalash va yozishni har doim <b>Torii</b> bajaradi (Torii kaliti shart). Tarjimani esa tanlangan model qiladi: Gemini, OpenRouter yoki Groq kalitingiz bo'lsa, Torii kreditidan tejaysiz (rasmiga 1 kredit).", [Object.keys(PROV).slice(0, 2).map(p => B((c.engine == p ? "✅ " : "") + PROV[p], "eng:" + p)), Object.keys(PROV).slice(2).map(p => B((c.engine == p ? "✅ " : "") + PROV[p], "eng:" + p)), back]);
    }
    if (a == "keys") {
      if (!b) return show(id, mid, "🔑 <b>API kalitlar</b>\nQaysi xizmat kaliti?", [Object.keys(PROV).slice(0, 2).map(p => B(`${PROV[p]} (${c.keys[p].length})`, "keys:" + p)), Object.keys(PROV).slice(2).map(p => B(`${PROV[p]} (${c.keys[p].length})`, "keys:" + p)), back]);
      const l = c.keys[b].map((k, i) => `${i + 1}. <code>${esc(mask(k))}</code>`).join("\n") || "hali yo'q";
      return show(id, mid, `🔑 <b>${PROV[b]} kalitlari</b>\n${l}\n\nBir nechta kalit qo'shsangiz, navbat bilan ishlatiladi.`, [[B("➕ Kalit qo'shish", "ka:" + b)], ...c.keys[b].map((k, i) => [B(`🗑 ${i + 1}-kalitni o'chirish`, "kd:" + b + ":" + i)]), [B("⬅️ Orqaga", "keys")]]);
    }
    if (a == "ka") { ST.set(id, { kind: "key", p: b, mid }); return say(id, `🔑 ${PROV[b]} API kalitini yuboring (xabar xavfsizlik uchun avtomatik o'chiriladi).`); }
    if (a == "kd") { c.keys[b].splice(+e, 1); await saveCfg(); return onCb(id, mid, "keys:" + b); }
    if (a == "model") {
      if (b && !e) { ST.set(id, { kind: "model", p: b, mid }); return say(id, `🤖 ${PROV[b]} uchun model nomini yuboring.\nHozirgi: <code>${esc(c.models[b] || "—")}</code>\nStandart: <code>${esc(MODEL0[b])}</code>\n(Torii modellari ro'yxati: toriitranslate.com/api → Translate → Translator)`); }
      return show(id, mid, "🤖 <b>Model</b>\nQaysi xizmat modelini o'zgartirasiz?\n\n" + Object.keys(PROV).map(p => `${PROV[p]}: <code>${esc(c.models[p])}</code>`).join("\n"), [Object.keys(PROV).slice(0, 2).map(p => B(PROV[p], "model:" + p)), Object.keys(PROV).slice(2).map(p => B(PROV[p], "model:" + p)), back]);
    }
    if (a == "prompt") {
      if (b == "set") { ST.set(id, { kind: "prompt", mid }); return say(id, "📝 Yangi promptni yuboring (eng ko'pi bilan 2000 belgi, inglizcha yozgan ma'qul)."); }
      if (b == "def") { c.prompt = PROMPT0; await saveCfg(); return onCb(id, mid, "prompt"); }
      return show(id, mid, `📝 <b>Tarjima prompti</b> (${c.prompt.length}/2000)\n\n<pre>${esc(c.prompt.slice(0, 900))}${c.prompt.length > 900 ? "…" : ""}</pre>\nTozalash va yozuv joylashtirishni Torii o'zi qiladi, shuning uchun prompt faqat tarjima uchun.`, [[B("✏️ O'zgartirish", "prompt:set"), B("♻️ Standart", "prompt:def")], back]);
    }
    if (a == "gl") {
      if (b == "set") { ST.set(id, { kind: "gl", mid }); return say(id, "📖 Lug'atni yuboring, har qatorda bittadan:\n<code>Remina = Remina, qiz, qahramon</code>\n<code>霊石 = Ruh toshi</code>"); }
      if (b == "clr") { c.glossary = ""; await saveCfg(); return onCb(id, mid, "gl"); }
      return show(id, mid, `📖 <b>Lug'at</b> (${glossJson(c.glossary).length} ta)\n\n<pre>${esc(c.glossary.slice(0, 800)) || "bo'sh"}</pre>\nIsmlar va atamalar barcha sahifalarda bir xil tarjima qilinadi.`, [[B("✏️ Yozish", "gl:set"), B("🗑 Tozalash", "gl:clr")], back]);
    }
    if (a == "opt") {
      const o = c.opt, cyc = (k, arr) => { o[k] = arr[(arr.indexOf(o[k]) + 1) % arr.length]; };
      if (b == "stroke") o.stroke = !o.stroke; if (b == "bub") o.bubbles = !o.bubbles; if (b == "al") cyc("align", ["auto", "left", "center", "right"]); if (b == "mf") cyc("minfont", [6, 10, 14, 18]); if (b == "re") cyc("reason", ["none", "low", "medium", "high"]); if (b == "fb") o.fallback = !o.fallback;
      if (b) await saveCfg();
      const on = v => v ? "✅" : "❌";
      return show(id, mid, "⚙️ <b>Qo'shimcha sozlamalar</b>\n\n• Kontur: matn atrofidagi ramka\n• Faqat pufaklar: ✅ bo'lsa SFX va fon yozuvlari tegilmaydi (lekin tizim oynalari ham o'tib ketishi mumkin)\n• Fikrlash: murakkab sahifalar uchun (kreditni ko'proq sarflaydi)\n• Zaxira: kalitingiz xato bersa Torii modeli tarjima qiladi (kredit ketadi)", [[B(`${on(o.stroke)} Kontur`, "opt:stroke"), B(`${on(o.bubbles)} Faqat pufaklar`, "opt:bub")], [B("↔️ Tekislash: " + o.align, "opt:al"), B("🔡 Min. o'lcham: " + o.minfont, "opt:mf")], [B("🧠 Fikrlash: " + o.reason, "opt:re"), B(`${on(o.fallback)} Zaxira`, "opt:fb")], back]);
    }
    if (a == "bal") {
      const k = pick(c, "torii"); if (!k) return say(id, "Avval Torii kalitini kiriting.");
      const r = await fetch("https://api.toriitranslate.com/api/credits", { headers: { Authorization: "Bearer " + k } }).catch(() => null), j = r && await r.json().catch(() => null);
      return say(id, j && j.credits !== undefined ? `💳 Torii balansi: <b>${j.credits}</b> kredit` : "Balansni olib bo'lmadi. Kalitni tekshiring.");
    }
    if (a == "font") {
      if (b == "add") { ST.set(id, { kind: "font", mid }); return say(id, "🔤 Font fayllarini (.ttf yoki .otf) hujjat sifatida yuboring. Bir nechta yuborsangiz bo'ladi. Tugagach «⬅️ Orqaga» ni bosing.\n\nEslatma: font lotin harflarini va oʻ gʻ belgilarini qo'llashi kerak."); }
      if (b == "own") { c.own = !c.own; await saveCfg(); return onCb(id, mid, "font"); }
      if (b == "del") { const l = await FC().find({}, { projection: { data: 0 } }).toArray(); const f = l[+e]; if (f) { await FC().deleteOne({ _id: f._id }); await refreshRoles(c); } return onCb(id, mid, "font"); }
      if (b == "re") { await refreshRoles(c); return onCb(id, mid, "font"); }
      if (b == "t") { const f = TFONTS[+e]; if (f) { c.font = f[1]; await saveCfg(); } return onCb(id, mid, "font"); }
      const l = (await FC().find({}, { projection: { data: 0 } }).toArray()).map(d => d.meta), nm = f => f ? esc(f.replace(/\.[^.]+$/, "")) : "—", fm = c.fmap;
      const lines = l.map((f, i) => `${i + 1}. ${esc(f.family)} (${f.weight}${f.italic ? ", italic" : ""}) ${f.ok ? "✅" : "⚠️ " + (f.err ? "o'qib bo'lmadi" : f.miss ? "yetishmaydi: " + esc(f.miss.slice(0, 12)) : "oʻ/gʻ belgisi yo'q")}`).join("\n") || "hali font yuklanmagan";
      const txt = `🔤 <b>Fontlar</b>\n\n${lines}\n\nBot tanlagan variantlar:\n💬 Suhbat: <b>${nm(fm.dialog)}</b>\n📢 Qichqiriq: <b>${nm(fm.shout)}</b>\n🖥 Tizim oynasi: <b>${nm(fm.system)}</b>\n💭 Ichki ovoz/rivoyat: <b>${nm(fm.narration)}</b>\n\nMening fontlarim: ${c.own ? "✅ yoqilgan" : "❌ o'chiq"} (o'chiq bo'lsa Torii shrifti: <b>${esc(c.font)}</b>)`;
      return show(id, mid, txt, [[B("➕ Font yuklash", "font:add"), B("🔄 Qayta tanlash", "font:re")], [B((c.own ? "✅" : "❌") + " Mening fontlarim", "font:own")], ...l.map((f, i) => [B(`🗑 ${i + 1}. ${f.family.slice(0, 24)}`, "font:del:" + i)]), TFONTS.map((f, i) => B((c.font == f[1] ? "✅ " : "") + f[0], "font:t:" + i)).slice(0, 3), TFONTS.map((f, i) => B((c.font == f[1] ? "✅ " : "") + f[0], "font:t:" + i)).slice(3), back]);
    }
  }

  // ---------- kirish nuqtasi ----------
  async function startCollect(id) {
    const c = await cfg(); if (!c.keys.torii.length) return say(id, "Avval Torii API kalitini kiriting: /tarjima_sozlash → API kalitlar");
    if (c.engine != "torii" && !c.keys[c.engine].length) return say(id, `${PROV[c.engine]} kaliti yo'q. /tarjima_sozlash orqali kiriting yoki tarjimonni almashtiring.`);
    if (RUN) return say(id, "Hozir boshqa tarjima ketmoqda, tugashini kuting.");
    ST.set(id, { kind: "collect", files: [] });
    return say(id, `🌐 <b>Tarjima</b> · ${PROV[c.engine]}\nPDF yoki rasmlarni (JPG, PNG, WEBP) yuboring. Har bir PDF alohida bob bo'ladi, ketma-ket rasmlar esa bitta bob.\nTayyor bo'lgach «▶️ Boshlash» ni bosing.`, [[B("▶️ Boshlash", "go"), B("🗑 Tozalash", "clr")], [B("✖️ Bekor qilish", "x")]]);
  }
  async function handle(u) {
    const q = u.callback_query;
    if (q) {
      if (!/^tr:/.test(q.data || "")) return false;
      tg("answerCallbackQuery", { callback_query_id: q.id }).catch(() => {});
      const id = q.message && q.message.chat.id; if (!id || !ADMINS.has(String(q.from.id))) return true;
      await onCb(id, q.message.message_id, q.data.slice(3)).catch(e => (console.error("tr cb:", e), say(id, "Xato: " + esc(e.message)))); return true;
    }
    const m = u.message; if (!m || m.chat.type !== "private" || !m.from || !ADMINS.has(String(m.from.id))) return false;
    const id = m.chat.id, text = (m.text || "").trim(), st = ST.get(id);
    if (/^\/tarjima_sozlash/i.test(text)) { ST.delete(id); await mainMenu(id); return true; }
    if (/^\/tarjima(@\w+)?\s*$/i.test(text)) { await startCollect(id); return true; }
    if (/^\/(start|cancel)/i.test(text)) { if (st && st.kind != "run") ST.delete(id); return false; }
    if (!st) return false;
    if (text.startsWith("/")) { if (st.kind != "collect" && st.kind != "run") ST.delete(id); return false; } // boshqa buyruqlar asosiy botga o'tadi
    const c = await cfg();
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
      if ((d.file_size || 0) > 8 * 1048576) { await say(id, "Font 8 MB dan kichik bo'lishi kerak."); return true; }
      if (await FC().countDocuments() >= 12) { await say(id, "Fontlar soni 12 tadan oshmasin. Avval keraksizini o'chiring."); return true; }
      const buf = await dl(d.file_id), meta = analyze(buf, d.file_name);
      await FC().replaceOne({ _id: d.file_name }, { _id: d.file_name, data: buf, meta }, { upsert: true }); await refreshRoles(c);
      const fm = c.fmap, nm = f => f ? esc(f.replace(/\.[^.]+$/, "")) : "—";
      await say(id, `${meta.ok ? "✅" : "⚠️"} <b>${esc(meta.family)}</b> qo'shildi${meta.ok ? "" : meta.err ? " (o'qib bo'lmadi)" : meta.miss ? ` — yetishmaydigan belgilar: <code>${esc(meta.miss.slice(0, 20))}</code>` : " — oʻ/gʻ uchun belgi topilmadi"}\n\n💬 Suhbat: <b>${nm(fm.dialog)}</b>\n📢 Qichqiriq: <b>${nm(fm.shout)}</b>\n🖥 Tizim: <b>${nm(fm.system)}</b>\n💭 Rivoyat: <b>${nm(fm.narration)}</b>`, [[B("⬅️ Fontlar", "font")]]); return true;
    }
    if (!text) return false;
    if (st.kind == "key") {
      tg("deleteMessage", { chat_id: id, message_id: m.message_id }).catch(() => {});
      const k = text.replace(/\s+/g, ""); if (k.length < 8) { await say(id, "Kalit juda qisqa. Qaytadan yuboring."); return true; }
      if (!c.keys[st.p].includes(k)) c.keys[st.p].push(k); await saveCfg(); ST.delete(id); await say(id, `✅ ${PROV[st.p]} kaliti qo'shildi: <code>${esc(mask(k))}</code>`); await onCb(id, null, "keys:" + st.p); return true;
    }
    if (st.kind == "model") { c.models[st.p] = text.slice(0, 120); await saveCfg(); ST.delete(id); await say(id, `✅ ${PROV[st.p]} modeli: <code>${esc(c.models[st.p])}</code>`); await onCb(id, null, "model"); return true; }
    if (st.kind == "prompt") { if (text.length > 2000) { await say(id, `Prompt ${text.length} belgi, 2000 dan oshmasin.`); return true; } c.prompt = text; await saveCfg(); ST.delete(id); await say(id, "✅ Prompt yangilandi."); await onCb(id, null, "prompt"); return true; }
    if (st.kind == "gl") { c.glossary = text.slice(0, 8000); await saveCfg(); ST.delete(id); await say(id, `✅ Lug'at saqlandi: ${glossJson(c.glossary).length} ta yozuv.`); await onCb(id, null, "gl"); return true; }
    return false;
  }
  async function restoreJobs() {
    for (const d of await C.find({ _id: { $regex: "^trjob:" } }).toArray()) {
      const id = Number(d._id.slice(6)); if (RUN || ST.has(id)) continue;
      ST.set(id, { kind: "run" }); say(id, "♻️ Server yangilandi. Tarjima to'xtagan joyidan davom ettiriladi (tugallanmagan bob boshidan qayta boshlanadi)."); runJob(id, { files: d.files, from: d.from || 0, ctx: d.ctx });
    }
  }
  setTimeout(() => restoreJobs().catch(e => console.error("restoreJobs:", e.message)), +process.env.RESTORE_DELAY_MS || 25000);
  return { handle, _t: { PdfOut, analyze, roles, typeset, glossJson, torii, cfg } };
};
