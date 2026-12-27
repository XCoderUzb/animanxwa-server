# AniManxwa server

## Render API

Deploy this repository as a Render Web Service with `npm install` and `npm start`.
Required environment: `MONGODB_URI`, `ADMIN_PASS_1`, `ADMIN_PASS_2`.
On Render, the bot is disabled by default so its work does not consume API memory.
Set `BOT_ENABLED=true` only if you explicitly want the bot on Render.
Keep the API URL in the central config repository; it should point to this Render service.

## Railway bot worker

Deploy the same repository as a separate Railway service with `npm install` and
`npm start`. Generate a Railway public domain and set:

- `BOT_ONLY=true`
- `BOT_ENABLED=true`
- `BOT_TOKEN`
- `MONGODB_URI` (same database as the Render API)
- `TG_ADMINS` (optional)
- `TG_API_ID` and `TG_API_HASH` (optional; large Telegram uploads)
- R2 and Cloudinary environment variables used by bot uploads (as applicable)

When Railway provides `RAILWAY_PUBLIC_DOMAIN` or `RAILWAY_STATIC_URL`, bot-only
mode is enabled automatically. You can explicitly set `BOT_ONLY=true` as well.
Only `/health` and the Telegram webhook are publicly reachable; API requests
remain on Render. Admin passwords are not needed by this service.
