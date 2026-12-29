// Admin foydalanuvchiga tanga beradi (ilova ID raqami bo'yicha). server.js va bot.js ishlatadi.
module.exports = async (db, uid, n) => {
  uid = String(uid || "").replace(/\s/g, ""); n = Math.floor(+n);
  if (!/^\d{10,40}$/.test(uid)) throw Error("ID raqami noto'g'ri");
  if (!(n >= 1 && n <= 1000000)) throw Error("Tanga soni 1 dan 1000000 gacha bo'lsin");
  const D = db.collection("dev"), acc = await db.collection("acc").findOne({ uid });
  if (!acc && !(await D.findOne({ _id: uid }))) throw Error("Bunday ID topilmadi");
  await D.updateOne({ _id: uid }, { $inc: { cp: n } }, { upsert: true }); // hamyon ochilganda qo'shiladi
  const body = `Sizga ${n} ta tanga berildi 🪙`;
  await db.collection("notif").insertOne({ at: Date.now(), kind: "msg", to: uid, title: "AniManxwa", body });
  let tgSent = false;
  if (acc && acc.tg && process.env.BOT_TOKEN) tgSent = await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: acc.tg, text: body }) }).then(r => r.ok).catch(() => false);
  return { n, tgSent, login: !!acc };
};
