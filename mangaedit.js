// /MangaEdit: admin PDF yuboradi -> Mini App'da tahrirlaydi -> tayyor PDF botga qaytadi.
const express = require("express"), crypto = require("crypto"), path = require("path");
module.exports = ({ app, tg, say, ADMINS, dl, db }) => {
  const SS = db.collection("medit"), WAIT = new Set(), DAY = 864e5;
  const raw = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || process.env.RAILWAY_PUBLIC_DOMAIN || "";
  const base = (/^https?:\/\//i.test(raw) ? raw : "https://" + raw).replace(/\/+$/, "");
  const sess = async q => { const s = await SS.findOne({ _id: String(q.query.s || "") }); return s && Date.now() - s.at < DAY && ADMINS.has(s.uid) ? s : null; };
  const guard = fn => async (q, r) => { try { const s = await sess(q); if (!s) return r.status(403).send("Sessiya tugagan. Botda /MangaEdit yozing."); await fn(s, q, r); } catch (e) { console.error("medit:", e.message); r.status(500).send(e.message); } };
  const fonts = () => db.collection("trfonts");
  app.get("/mangaedit", (q, r) => r.sendFile(path.join(__dirname, "mangaedit.html")));
  app.get("/api/medit/pdf", guard(async (s, q, r) => r.type("application/pdf").send(await dl(s.fid))));
  app.get("/api/medit/fonts", guard(async (s, q, r) => r.json((await fonts().find({}, { projection: { _id: 1 } }).toArray()).map(x => x._id))));
  app.get("/api/medit/font", guard(async (s, q, r) => { const d = await fonts().findOne({ _id: String(q.query.n || "") }); if (!d) return r.sendStatus(404); r.type("font/ttf").send(Buffer.isBuffer(d.data) ? d.data : d.data.buffer); }));
  app.post("/api/medit/done", express.raw({ type: "application/pdf", limit: "49mb" }), guard(async (s, q, r) => {
    const f = new FormData(); f.append("chat_id", s.uid); f.append("caption", "✅ Tayyor PDF");
    f.append("document", new Blob([q.body], { type: "application/pdf" }), "uz_" + s.name);
    const j = await (await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/sendDocument`, { method: "POST", body: f })).json();
    if (!j.ok) throw Error(j.description); r.json({ ok: 1 });
  }));
  async function handle(u) {
    const m = u.message; if (!m || !m.from || m.chat.type !== "private") return false;
    const id = String(m.from.id), t = (m.text || "").trim();
    if (/^\/mangaedit(@\w+)?$/i.test(t)) { if (!ADMINS.has(id)) return false; WAIT.add(id); await say(id, "📄 PDF faylni yuboring (20 MB gacha). Bekor: /cancel"); return true; }
    if (!WAIT.has(id)) return false;
    if (/^\//.test(t)) { WAIT.delete(id); return false; }
    const d = m.document;
    if (!d || !/\.pdf$/i.test(d.file_name || "")) { await say(id, "PDF fayl yuboring yoki /cancel."); return true; }
    if (d.file_size > 20 * 1024 * 1024) { await say(id, "Fayl 20 MB dan katta. PDF ni bo'lib yuboring."); return true; }
    WAIT.delete(id); const s = crypto.randomBytes(24).toString("hex");
    await SS.deleteMany({ at: { $lt: Date.now() - DAY } });
    await SS.insertOne({ _id: s, uid: id, fid: d.file_id, name: d.file_name, at: Date.now() });
    await tg("sendMessage", { chat_id: id, text: "Mini App orqali tahrirlang 👇", reply_markup: { inline_keyboard: [[{ text: "✏️ Tahrirlash", web_app: { url: `${base}/mangaedit?s=${s}` } }]] } });
    return true;
  }
  return { handle };
};
