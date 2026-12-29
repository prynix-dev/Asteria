// Asteria Island server: serves the page and stores every wish in SQLite.
// Needs Node.js 22.13+ (built-in node:sqlite). No other dependency is required;
// install `nodemailer` only if you want reminder e-mails to be sent.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const root = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const DB_FILE = process.env.DB_FILE || path.join(root, "data", "asteria.db");
const CORS_ORIGIN = process.env.CORS_ORIGIN || "*";   // set to your site if the page is hosted elsewhere
const SMTP_URL = process.env.SMTP_URL || "";            // e.g. smtps://user:pass@smtp.example.com
const MAIL_FROM = process.env.MAIL_FROM || "Asteria Island <no-reply@example.com>";
const SITE_URL = process.env.SITE_URL || "";

fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
const db = new DatabaseSync(DB_FILE);
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS wishes (
    id TEXT PRIMARY KEY,
    slot INTEGER NOT NULL UNIQUE,
    name TEXT NOT NULL,
    message TEXT NOT NULL,
    color TEXT NOT NULL,
    shape TEXT NOT NULL,
    material TEXT NOT NULL,
    detail TEXT NOT NULL,
    wish_date TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    reminder_email TEXT,
    reminder_date TEXT,
    reminder_sent INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_reminder ON wishes (reminder_sent, reminder_date);
`);

const listAll = db.prepare(`SELECT id, slot, name, message, color, shape, material, detail,
  wish_date AS wishDate, created_at AS createdAt FROM wishes ORDER BY created_at`);
const insert = db.prepare(`INSERT INTO wishes
  (id, slot, name, message, color, shape, material, detail, wish_date, created_at, reminder_email, reminder_date)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
const due = db.prepare(`SELECT * FROM wishes WHERE reminder_sent = 0 AND reminder_date IS NOT NULL
  AND reminder_date <= ?`);
const markSent = db.prepare(`UPDATE wishes SET reminder_sent = 1 WHERE id = ?`);

const str = (v, max) => (typeof v === "string" && v.length <= max ? v : null);
const day = v => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");

function validate(body) {
  const w = {
    id: str(body.id, 40), name: str(body.name, 45), message: str(body.message, 500),
    color: str(body.color, 16), shape: str(body.shape, 24), material: str(body.material, 24),
    detail: str(body.detail, 24), wishDate: day(body.wishDate),
    createdAt: new Date().toISOString(), slot: body.slot
  };
  if (!w.id || !/^W-[A-Z0-9-]{4,36}$/.test(w.id)) return null;
  if (!w.name?.trim() || !w.message?.trim()) return null;
  if (!w.color || !w.shape || !w.material || !w.detail) return null;
  if (!Number.isInteger(w.slot) || w.slot < 0 || w.slot > 1_000_000) return null;
  const r = body.reminder;
  w.reminder = null;
  if (r) {
    const email = str(r.email, 254), date = day(r.date);
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || !date) return null;
    w.reminder = { email, date };
  }
  return w;
}

// Simple per-IP limit: 30 new wishes per hour.
const hits = new Map();
function limited(ip) {
  const now = Date.now(), list = (hits.get(ip) || []).filter(t => now - t < 3_600_000);
  list.push(now); hits.set(ip, list);
  return list.length > 30;
}

const send = (res, status, data, extra = {}) => {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": CORS_ORIGIN,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": "no-store", ...extra
  });
  res.end(JSON.stringify(data));
};

async function readJson(req) {
  let size = 0; const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 20_000) throw new Error("too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString() || "{}");
}

const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
  ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".ico": "image/x-icon" };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  try {
    if (req.method === "OPTIONS") return send(res, 204, {});
    if (url.pathname === "/api/wishes" && req.method === "GET") return send(res, 200, listAll.all());
    if (url.pathname === "/api/wishes" && req.method === "POST") {
      const ip = req.headers["x-forwarded-for"]?.split(",")[0].trim() || req.socket.remoteAddress;
      if (limited(ip)) return send(res, 429, { error: "rate" });
      const w = validate(await readJson(req));
      if (!w) return send(res, 400, { error: "invalid" });
      try {
        insert.run(w.id, w.slot, w.name.trim(), w.message.trim(), w.color, w.shape, w.material,
          w.detail, w.wishDate, w.createdAt, w.reminder?.email ?? null, w.reminder?.date ?? null);
      } catch (error) {
        if (String(error.message).includes("UNIQUE")) {
          const same = db.prepare("SELECT 1 FROM wishes WHERE id = ?").get(w.id);
          return send(res, same ? 200 : 409, same ? { ok: true } : { error: "slot" });
        }
        throw error;
      }
      const { reminder, ...publicWish } = w;       // e-mail addresses are never sent back
      return send(res, 201, publicWish);
    }
    if (url.pathname.startsWith("/api/")) return send(res, 404, { error: "not found" });

    // Static files (the page lives in ./public).
    let file = path.normalize(path.join(root, "public", url.pathname === "/" ? "index.html" : url.pathname));
    if (!file.startsWith(path.join(root, "public"))) { res.writeHead(403).end(); return; }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, "public", "index.html");
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  } catch (error) {
    console.error(error);
    send(res, 500, { error: "server" });
  }
});

// Reminder e-mails: checked every hour, sent once on (or after) the chosen day.
let transport = null;
if (SMTP_URL) {
  try { transport = (await import("nodemailer")).default.createTransport(SMTP_URL); }
  catch { console.warn("SMTP_URL is set but 'nodemailer' is not installed: npm i nodemailer"); }
}
async function sendReminders() {
  const today = new Date().toISOString().slice(0, 10);
  for (const w of due.all(today)) {
    if (!transport) { console.log(`[reminder due] ${w.id} -> ${w.reminder_email} (no SMTP configured)`); continue; }
    try {
      await transport.sendMail({
        from: MAIL_FROM, to: w.reminder_email,
        subject: "Did your wish come true? ✧ Asteria Island",
        text: `Hello ${w.name},\n\nOn ${w.wish_date || "the day you made it"} you hung a lock on Asteria Island (${w.id}) with this wish:\n\n“${w.message}”\n\nHas it come true?\n${SITE_URL}\n`
      });
      markSent.run(w.id);
    } catch (error) { console.error("mail failed", w.id, error.message); }
  }
}
setInterval(sendReminders, 3_600_000).unref();
sendReminders();

server.listen(PORT, () => console.log(`Asteria Island on http://localhost:${PORT}  (db: ${DB_FILE})`));
