/* Vercel serverless function: public event submissions for ourairdrie.ca.
 *
 * Flow: the Events page form POSTs here. We run lightweight, no-CAPTCHA spam
 * checks, then write the submission to Supabase `form_submissions` with
 * form_type = "event_submission" and payload.status = "pending". Nothing goes
 * live automatically: the CRM moderation queue (crm/moderate-events) is where
 * Camilo approves a submission, which inserts it into the `events` table.
 *
 * Spam protection (no CAPTCHA):
 *   - honeypot: a hidden "company" field that humans never see or fill
 *   - time-trap: reject if the form was submitted implausibly fast
 *   - soft rate limit: per-IP, in-memory (best-effort; resets on cold start)
 *
 * The Supabase anon key is public (it already ships in the site bundle and is
 * the same key the other forms use); it is safe to inline here. No service_role
 * key is used by this function.
 */

const SUPABASE_URL = "https://qehxqhgpypublcqxocgt.supabase.co/rest/v1/form_submissions";
const ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFlaHhxaGdweXB1YmxjcXhvY2d0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODIzMDM4MDUsImV4cCI6MjA5Nzg3OTgwNX0.sj8mCISeMRHqSP-6nOgMtuzn8segvXiD4BccVDXB8jA";

// in-memory soft rate limit (per warm instance)
const RATE = new Map(); // ip -> [timestamps]
const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 5;
const MIN_FILL_MS = 2500; // a human takes at least a couple of seconds

function clean(v, max) {
  return String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max || 500);
}
function cleanMultiline(v, max) {
  // keep newlines (paragraphs), strip other control chars
  return String(v == null ? "" : v).replace(/\r\n/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim().slice(0, max || 500);
}
function validEmail(e) {
  e = String(e || "");
  return e.length <= 180 && /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(e);
}
function safeUrl(v, max) {
  v = clean(v, max);
  return /^https?:\/\//i.test(v) ? v : "";
}
function validDate(d) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  var t = new Date(d + "T00:00:00");
  if (isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== d) return false; // real calendar date
  var today = new Date(); today.setHours(0, 0, 0, 0);
  return t.getTime() >= today.getTime() - 86400000; // allow today (tz slack), reject clearly-past
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "Method not allowed" }); return; }
  const b = req.body || {};

  // 1) honeypot: if the hidden field is filled, it's a bot. Pretend success, drop it.
  if (clean(b.company, 100)) { res.status(200).json({ success: true }); return; }

  // 2) time-trap: too fast to be a real person filling the form.
  const dt = Date.now() - Number(b.ts || 0);
  if (!b.ts || isNaN(dt) || dt < MIN_FILL_MS) { res.status(200).json({ success: true }); return; }

  // 3) soft per-IP rate limit
  const ip = (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket?.remoteAddress || "unknown";
  const now = Date.now();
  if (RATE.size > 500) { for (const [k, v] of RATE) { if (!v.some(t => now - t < WINDOW_MS)) RATE.delete(k); } }
  const hits = (RATE.get(ip) || []).filter(t => now - t < WINDOW_MS);
  if (hits.length >= MAX_PER_WINDOW) { res.status(429).json({ error: "Too many submissions. Please try again later." }); return; }

  // required fields
  const title = clean(b.title, 160);
  const date = clean(b.date, 20); // YYYY-MM-DD
  const email = clean(b.organizer_email, 180);
  if (!title || !validDate(date) || !validEmail(email)) {
    res.status(400).json({ error: "Please fill in the event title, a valid upcoming date (YYYY-MM-DD), and your email." });
    return;
  }

  const payload = {
    title: title,
    event_date: date,
    event_time: clean(b.time, 80),
    venue: clean(b.venue, 160),
    description: cleanMultiline(b.description, 2000),
    url: safeUrl(b.url, 400),
    photo_url: safeUrl(b.photo, 400),
    organizer_email: email,
    source: "website",
    status: "pending",
    submitted_at: new Date().toISOString()
  };

  try {
    const r = await fetch(SUPABASE_URL, {
      method: "POST",
      headers: {
        apikey: ANON_KEY,
        Authorization: "Bearer " + ANON_KEY,
        "Content-Type": "application/json",
        Prefer: "return=minimal"
      },
      body: JSON.stringify({ form_type: "event_submission", payload: payload })
    });
    if (!r.ok) { const t = await r.text(); res.status(502).json({ error: "Could not save submission", detail: t.slice(0, 200) }); return; }

    hits.push(now); RATE.set(ip, hits);
    res.status(200).json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "Submit failed", message: err.message });
  }
};
