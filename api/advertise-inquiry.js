/* Vercel serverless function: /advertise enquiry form for ourairdrie.ca.
 *
 * Flow: the /advertise "Get started" form POSTs here. We run the same lightweight,
 * no-CAPTCHA spam checks as api/submit-event.js (honeypot + time-trap + soft
 * per-IP rate limit), save the enquiry to Supabase `form_submissions` with
 * form_type = "advertise_inquiry", then email the "🔔" owner notification to
 * contact@ourairdrie.ca (reply-to = the enquirer) so Camilo can reply directly.
 *
 * The Supabase anon key is public (it already ships in the site bundle and is the
 * same key the other forms use); safe to inline. No service_role key is used.
 * ZOHO_APP_PASSWORD is the only secret, read from the Vercel env var (already set,
 * same one api/welcome-email.js uses). The owner notification is best-effort and
 * never blocks the user's success response once the row is saved.
 */

const nodemailer = require("nodemailer");

const SUPABASE_URL = "https://qehxqhgpypublcqxocgt.supabase.co/rest/v1/form_submissions";
const ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFlaHhxaGdweXB1YmxjcXhvY2d0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODIzMDM4MDUsImV4cCI6MjA5Nzg3OTgwNX0.sj8mCISeMRHqSP-6nOgMtuzn8segvXiD4BccVDXB8jA";
const NOTIFY_TO = "contact@ourairdrie.ca";

// in-memory soft rate limit (per warm instance)
const RATE = new Map(); // ip -> [timestamps]
const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 6;
const MIN_FILL_MS = 2500; // a human takes at least a couple of seconds

function clean(v, max) {
  return String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max || 300);
}
function cleanMultiline(v, max) {
  return String(v == null ? "" : v).replace(/\r\n/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim().slice(0, max || 1500);
}
function validEmail(e) {
  e = String(e || "");
  return e.length <= 180 && /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(e);
}
function esc(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "Method not allowed" }); return; }
  const b = req.body || {};

  // 1) honeypot: hidden "company" field; humans never fill it. Pretend success, drop it.
  if (clean(b.company, 100)) { res.status(200).json({ success: true }); return; }

  // 2) time-trap: too fast to be a real person filling the form.
  const dt = Date.now() - Number(b.ts || 0);
  if (!b.ts || isNaN(dt) || dt < MIN_FILL_MS) { res.status(200).json({ success: true }); return; }

  // 3) soft per-IP rate limit
  const ip = (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket?.remoteAddress || "unknown";
  const now = Date.now();
  if (RATE.size > 500) { for (const [k, v] of RATE) { if (!v.some(t => now - t < WINDOW_MS)) RATE.delete(k); } }
  const hits = (RATE.get(ip) || []).filter(t => now - t < WINDOW_MS);
  if (hits.length >= MAX_PER_WINDOW) { res.status(429).json({ error: "Too many enquiries. Please try again later, or email contact@ourairdrie.ca." }); return; }

  // required fields
  const business = clean(b.business, 120);
  const name = clean(b.name, 80);
  const email = clean(b.email, 180);
  if (!business || !name || !validEmail(email)) {
    res.status(400).json({ error: "Please add your business name, your name and a valid email." });
    return;
  }

  const phone = clean(b.phone, 40);
  const month = clean(b.month, 40);
  const message = cleanMultiline(b.message, 1500);

  // source / utm (optional)
  const utm = {};
  if (b.utm && typeof b.utm === "object") {
    for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]) {
      if (b.utm[k]) utm[k] = clean(b.utm[k], 120);
    }
  }
  const referrer = clean(b.ref, 300);
  const source = clean(b.source, 60) || "advertise";

  const payload = {
    business: business,
    name: name,
    email: email,
    phone: phone,
    month: month,
    message: message,
    source: source,
    utm: utm,
    referrer: referrer,
    status: "new",
    submitted_at: new Date().toISOString()
  };

  // Save the enquiry first; everything else is best-effort.
  try {
    const r = await fetch(SUPABASE_URL, {
      method: "POST",
      headers: {
        apikey: ANON_KEY,
        Authorization: "Bearer " + ANON_KEY,
        "Content-Type": "application/json",
        Prefer: "return=minimal"
      },
      body: JSON.stringify({ form_type: "advertise_inquiry", payload: payload })
    });
    if (!r.ok) { const t = await r.text(); res.status(502).json({ error: "Could not save your enquiry", detail: t.slice(0, 200) }); return; }
    hits.push(now); RATE.set(ip, hits);
  } catch (err) {
    res.status(500).json({ error: "Submit failed", message: err.message });
    return;
  }

  // Owner notification (best-effort; the enquiry is already saved).
  try {
    const transporter = nodemailer.createTransport({
      host: "smtp.zohocloud.ca",
      port: 587,
      secure: false,
      auth: { user: "contact@ourairdrie.ca", pass: process.env.ZOHO_APP_PASSWORD }
    });
    const utmStr = Object.keys(utm).length ? Object.entries(utm).map(([k, v]) => k + "=" + v).join(", ") : "";
    const rows = [
      ["Business", business],
      ["Name", name],
      ["Email", email],
      ["Phone", phone || "—"],
      ["Month", month || "—"],
      ["Message", message || "—"],
      ["Source", source],
      ["UTM", utmStr || "—"],
      ["Referrer", referrer || "—"]
    ].map(([k, v]) => `<tr><td style="padding:3px 14px 3px 0;color:#6B6B6B;vertical-align:top;">${k}</td><td style="padding:3px 0;color:#1B3A4B;white-space:pre-wrap;">${esc(v)}</td></tr>`).join("");
    await transporter.sendMail({
      from: '"Our Airdrie" <contact@ourairdrie.ca>',
      to: NOTIFY_TO,
      replyTo: email,
      subject: `🔔 Advertise enquiry: ${business}`,
      html: `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:15px;color:#1B3A4B;">
        <p style="margin:0 0 12px;"><strong>New advertise enquiry</strong> from the /advertise form:</p>
        <table style="border-collapse:collapse;font-size:14px;">${rows}</table>
        <p style="margin:14px 0 0;color:#6B6B6B;font-size:13px;">Submitted through ourairdrie.ca/advertise. Reply to this email to respond to them directly.</p>
      </div>`
    });
  } catch (notifyErr) {
    // Owner notification is best-effort; the enquiry itself already succeeded.
  }

  res.status(200).json({ success: true });
};
