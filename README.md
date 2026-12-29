# Asteria Island — server

1. Install Node.js 22.13 or newer.
2. `node server.mjs` (default http://localhost:3000). Every wish goes into `data/asteria.db` (SQLite).
3. Back up by copying the `data/` folder.

Settings (environment variables):
- `PORT` — default 3000
- `DB_FILE` — database path (put it on a persistent disk on your host)
- `CORS_ORIGIN` — set to your site's address if the page is hosted on a different domain
  (then also add `<script>window.ASTERIA_API="https://your-server"</script>` before the page script)
- Reminder e-mails: `npm i nodemailer`, then set `SMTP_URL` (e.g. `smtps://user:pass@smtp.host`),
  `MAIL_FROM`, `SITE_URL`. The server checks every hour and mails each person once on their chosen day.

Old wishes saved in a visitor's browser are uploaded automatically the first time that browser opens the site.
Without a reachable server the page still works, saving to the browser only, and syncs later.

Deleting wishes: `node manage.mjs list`, `node manage.mjs delete W-XXXX`, or `node manage.mjs clear`.
A browser that still holds the wish in its own storage would upload it again, so also clear that browser's
copy (open the console and run `localStorage.removeItem("asteria-wishes-v1")`).
