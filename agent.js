// agent.js — kanal postlari havolasini sizning akkauntingizdan tanlangan botga birma-bir yuboradi.
// Kerak: TG_API_ID, TG_API_HASH, TG_SESSION (node agent-login.js bilan olinadi)
const crypto = require("crypto");
module.exports = ({ app, tg, say, esc, ADMINS, C, TOKEN, base, API_ID, API_HASH }) => {
  const ID = "agent", SESSION = process.env.TG_SESSION || "", MIN = 5, MAX = 3600;
  const get = async () => ({ on: false, interval: 30, channel: "", bot: "", from: 1, to: 0, ids: null, pos: 0, ver: 0, err: "", ...(await C.findOne({ _id: ID })) });
  const set = v => C.updateOne({ _id: ID }, { $set: v }, { upsert: true });

  const parseChannel = s => {
    let m = s.match(/t\.me\/c\/(\d+)/i); if (m) return { id: "-100" + m[1], link: n => `https://t.me/c/${m[1]}/${n}` };
    m = s.match(/^(?:@|(?:https?:\/\/)?t\.me\/(?:s\/)?)([a-z]\w{3,31})(?:\/\d+)?\/?$/i);
    return m ? { id: m[1], link: n => `https://t.me/${m[1]}/${n}` } : null;
  };
  const parseBot = s => {
    const m = s.match(/^(?:@|(?:https?:\/\/)?t\.me\/)(\w{2,29}bot)\/?(?:\?start=([\w-]+))?$/i);
    return m ? { name: m[1], start: m[2] || "" } : null;
  };

  let client = null, busy = false;
  const connect = () => client || (client = (async () => {
    const { TelegramClient } = require("telegram"), { StringSession } = require("telegram/sessions");
    const c = new TelegramClient(new StringSession(SESSION), API_ID, API_HASH, { connectionRetries: 5, floodSleepThreshold: 0 });
    c.setLogLevel("error"); await c.connect();
    if (!(await c.checkAuthorization())) throw Error("TG_SESSION yaroqsiz, qaytadan oling");
    await c.getDialogs({ limit: 200 }); // yopiq kanallarni ID orqali topish uchun
    return c;
  })().catch(e => { client = null; throw e; }));

  const tell = t => ADMINS.forEach(a => say(a, t));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // faqat shu sozlama (ver) o'zgarmagan bo'lsa yozadi
  const keep = (s, v) => C.updateOne({ _id: ID, ver: s.ver }, { $set: v });

  async function scan(c, ch, s) { // oraliqdagi mavjud postlarni 100 tadan so'raydi
    const ids = [], groups = new Set();
    for (let a = s.from; a <= s.to; a += 100) {
      const now = await get(); if (!now.on || now.ver !== s.ver) return;
      const want = Array.from({ length: Math.min(100, s.to - a + 1) }, (_, i) => a + i);
      for (const m of await c.getMessages(ch.id, { ids: want })) {
        if (!m || m.className === "MessageEmpty" || m.action) continue; // yo'q yoki xizmat xabari
        const g = m.groupedId ? String(m.groupedId) : "";
        if (g && groups.has(g)) continue; if (g) groups.add(g); // albom = bitta post
        ids.push(m.id);
      }
      await sleep(1000);
    }
    await keep(s, { ids, pos: 0, err: "" });
    tell(`🔎 Skaner tugadi: ${s.from}–${s.to} oralig'ida ${ids.length} ta post topildi.`);
  }

  async function tick() {
    if (busy || !SESSION || !API_ID) return; busy = true;
    let s;
    try {
      s = await get(); const now = Date.now();
      if (!s.on || now < (s.nextAt || 0)) return;
      // navbatni band qilish: ikki nusxa bir vaqtda yubormasin
      const lock = await C.updateOne({ _id: ID, on: true, nextAt: s.nextAt ?? null }, { $set: { nextAt: now + s.interval * 1000 } });
      if (!lock.modifiedCount) return;
      const ch = parseChannel(s.channel), bot = parseBot(s.bot); if (!ch || !bot || !s.to) return;
      const c = await connect();
      if (!s.ids) return await scan(c, ch, s);
      if (s.pos >= s.ids.length) { await keep(s, { on: false }); return tell(`✅ Agent tugatdi: ${s.pos} ta havola yuborildi.`); }
      if (bot.start && !s.started) { await c.sendMessage(bot.name, { message: "/start " + bot.start }); return await keep(s, { started: true }); }
      await c.sendMessage(bot.name, { message: ch.link(s.ids[s.pos]), linkPreview: false });
      await keep(s, { pos: s.pos + 1, err: "" });
    } catch (e) {
      const wait = e.seconds || 60, err = e.seconds ? `Telegram ${wait} soniya kutishni so'radi` : e.message;
      console.error("agent:", e.message);
      if (s && err !== s.err) tell("⚠️ Agent: " + esc(err));
      await set({ err, nextAt: Date.now() + (wait + 5) * 1000 });
    } finally { busy = false; }
  }
  setTimeout(() => setInterval(() => tick().catch(e => console.error("agent:", e.message)), 1000), 25000);

  // ---- bot buyruqlari ----
  const view = s => ({
    text: `🤖 Agent faoliyati: <b>${s.on ? "Online 🟢" : "O'chirilgan 🔴"}</b>\n${!s.to ? "Oraliq kiritilmagan" : !s.ids ? `Skaner: ${s.from}–${s.to} ${s.on ? "tekshirilmoqda..." : "(yoqilganda boshlanadi)"}` : `Yuborildi: ${s.pos} / ${s.ids.length}`}${s.err ? "\n⚠️ " + esc(s.err) : ""}`,
    reply_markup: { inline_keyboard: [[{ text: s.on ? "O'chirish" : "Yoqish", callback_data: s.on ? "agent:off" : "agent:on" }]] }
  });
  const problem = s => !SESSION || !API_ID ? "Serverda TG_API_ID, TG_API_HASH va TG_SESSION kerak." : !parseChannel(s.channel) || !parseBot(s.bot) || !s.to ? "Avval /agent_settings da kanal, bot va oraliqni kiriting." : "";

  async function handle(u) {
    const q = u.callback_query, m = q ? q.message : u.message, from = q ? q.from : m && m.from;
    if (!from || !m || m.chat.type !== "private") return false;
    const t = q ? q.data || "" : (m.text || "").trim();
    if (!/^(agent:(on|off)$|\/agent(_settings)?(@\w+)?$)/i.test(t)) return false;
    if (!ADMINS.has(String(from.id))) return false;
    const chat_id = m.chat.id;
    if (q) {
      const on = t === "agent:on", st = await get();
      // tugagan ish qayta yoqilsa darrov o'chib qoladi, shuning uchun sababini aytamiz
      const done = st.ids && st.pos >= st.ids.length ? "Bu ish tugagan. /agent_settings da yangi oraliq kiriting yoki «Qaytadan skanerlab» ni belgilab saqlang." : "";
      const why = on ? problem(st) || done : "";
      await tg("answerCallbackQuery", { callback_query_id: q.id, text: why, show_alert: !!why }).catch(() => {});
      console.log("agent tugmasi:", t, why ? "rad: " + why : "bajarilmoqda", `yuborilgan=${st.pos}/${st.ids ? st.ids.length : "-"}`);
      if (why) return true;
      await set({ on, nextAt: 0, err: "", ver: (await get()).ver });
      console.log("agent saqlandi: on =", (await get()).on);
      await tg("editMessageText", { chat_id, message_id: m.message_id, parse_mode: "HTML", ...view(await get()) }).catch(() => {});
    } else if (/_settings/i.test(t)) {
      if (!base) await say(chat_id, "Mini App uchun serverda PUBLIC_URL (https) kerak.");
      else await tg("sendMessage", { chat_id, text: "⚙️ Mini App ni ochish", reply_markup: { inline_keyboard: [[{ text: "Sozlamalar", web_app: { url: base + "/agent" } }]] } });
    } else await tg("sendMessage", { chat_id, parse_mode: "HTML", ...view(await get()) });
    return true;
  }

  // ---- Mini App ----
  const isAdmin = data => {
    const p = new URLSearchParams(data), hash = p.get("hash"); p.delete("hash");
    const str = [...p].map(([k, v]) => k + "=" + v).sort().join("\n");
    const key = crypto.createHmac("sha256", "WebAppData").update(TOKEN).digest();
    if (crypto.createHmac("sha256", key).update(str).digest("hex") !== hash || Date.now() / 1000 - p.get("auth_date") > 86400) return false;
    try { return ADMINS.has(String(JSON.parse(p.get("user")).id)); } catch (e) { return false; }
  };
  const api = fn => async (q, r) => {
    try { if (!isAdmin(q.headers["x-init-data"] || "")) return r.status(403).json({ error: "Ruxsat yo'q. Botda /agent_settings ni qayta oching." }); r.json(await fn(q.body || {})); }
    catch (e) { r.status(400).json({ error: e.message }); }
  };
  app.get("/agent", (q, r) => r.type("html").send(PAGE));
  const pub = async () => ({ ...(await get()), ids: undefined });
  app.get("/api/agent", api(pub));
  app.post("/api/agent", api(async b => {
    const s = await get(), channel = String(b.channel || "").trim(), bot = String(b.bot || "").trim(), interval = Math.round(+b.interval);
    if (!parseChannel(channel)) throw Error("Kanal havolasi noto'g'ri. Masalan: https://t.me/kanal_nomi");
    if (!parseBot(bot)) throw Error("Bot havolasi noto'g'ri. Masalan: https://t.me/nomi_bot");
    if (!(interval >= MIN && interval <= MAX)) throw Error(`Vaqt ${MIN} soniyadan 60 daqiqagacha bo'lsin.`);
    const from = Math.round(+b.from), to = Math.round(+b.to);
    if (!(from >= 1 && to >= from && to - from < 10000)) throw Error("Boshlash va to'xtash raqamini to'g'ri kiriting (ko'pi bilan 10000 ta post).");
    const v = { channel, bot, interval, from, to, err: "", nextAt: 0 };
    const rescan = b.restart || from !== s.from || to !== s.to || parseChannel(channel).id !== (parseChannel(s.channel) || {}).id;
    if (rescan) Object.assign(v, { ids: null, pos: 0, ver: s.ver + 1 });
    if (bot !== s.bot || b.restart) v.started = false;
    await set(v); return pub();
  }));
  return { handle, userClient: connect };
};
const PAGE = `<!doctype html><html lang="uz"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Agent sozlamalari</title><script src="https://telegram.org/js/telegram-web-app.js"></script><style>
body{margin:0;padding:20px;font:16px system-ui,sans-serif;background:var(--tg-theme-bg-color,#fff);color:var(--tg-theme-text-color,#111)}
label{display:block;margin:16px 0 6px}input,select,button{box-sizing:border-box;font:inherit;padding:12px;border-radius:10px;border:1px solid var(--tg-theme-hint-color,#999);background:var(--tg-theme-secondary-bg-color,#f2f2f2);color:inherit}
input{width:100%}.row{display:flex;gap:8px}.row input{flex:1}
button{width:100%;margin-top:20px;border:0;background:var(--tg-theme-button-color,#2481cc);color:var(--tg-theme-button-text-color,#fff)}
.check{display:flex;gap:8px;align-items:center}.check input{width:auto}#msg{margin-top:14px}
</style></head><body>
<label for="channel">Kanal havolasini qo'shish</label><input id="channel" placeholder="https://t.me/kanal_nomi">
<label for="from">Boshlash posti raqami</label><input id="from" type="number" min="1" inputmode="numeric">
<label for="to">To'xtash posti raqami</label><input id="to" type="number" min="1" inputmode="numeric">
<label for="bot">Havola yuboriluvchi bot</label><input id="bot" placeholder="https://t.me/nomi_bot">
<label for="num">Havolalar orasidagi vaqt</label><div class="row"><input id="num" type="number" min="1" inputmode="numeric"><select id="unit"><option value="1">soniya</option><option value="60">daqiqa</option></select></div>
<label class="check"><input id="restart" type="checkbox">Qaytadan skanerlab, boshidan yuborish</label>
<button id="save">Saqlash</button><div id="msg" role="status"></div>
<script>
const $=id=>document.getElementById(id),W=Telegram.WebApp;W.ready();W.expand();
async function call(body){const r=await fetch("/api/agent",{method:body?"POST":"GET",headers:{"Content-Type":"application/json","X-Init-Data":W.initData},body:body&&JSON.stringify(body)});const j=await r.json();if(!r.ok)throw Error(j.error);return j}
call().then(s=>{$("channel").value=s.channel;$("bot").value=s.bot;$("from").value=s.from;$("to").value=s.to||"";const m=s.interval%60===0;$("num").value=m?s.interval/60:s.interval;$("unit").value=m?60:1}).catch(e=>$("msg").textContent=e.message);
$("save").onclick=async()=>{$("save").disabled=true;try{await call({channel:$("channel").value,bot:$("bot").value,from:$("from").value,to:$("to").value,interval:$("num").value*$("unit").value,restart:$("restart").checked});$("restart").checked=false;$("msg").textContent="Saqlandi. Yoqish uchun botda /agent yozing."}catch(e){$("msg").textContent=e.message}$("save").disabled=false};
</script></body></html>`;
