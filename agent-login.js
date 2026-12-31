// Bir marta kompyuterda ishga tushiriladi: node agent-login.js
const { TelegramClient } = require("telegram"), { StringSession } = require("telegram/sessions");
const rl = require("readline").createInterface({ input: process.stdin, output: process.stdout });
const ask = t => new Promise(r => rl.question(t, r));
(async () => {
  const id = +(process.env.TG_API_ID || process.env.API_ID || await ask("API ID: "));
  const hash = process.env.TG_API_HASH || process.env.API_HASH || await ask("API HASH: ");
  const c = new TelegramClient(new StringSession(""), id, hash, { connectionRetries: 5 });
  await c.start({ phoneNumber: () => ask("Telefon (+992...): "), phoneCode: () => ask("Telegramdan kelgan kod: "), password: () => ask("2 bosqichli parol: "), onError: e => console.error(e.message) });
  console.log("\nTG_SESSION (hech kimga bermang):\n" + c.session.save());
  await c.disconnect(); rl.close(); process.exit(0);
})();
