/* Vercel serverless function: an owner submits listing details for ourairdrie.ca.
 *
 * Requires the short-lived token from claim-verify (proves the email was
 * verified for this claim). Writes the proposed details to
 * business_detail_submissions with status "pending" using the SERVICE ROLE.
 * Nothing goes public here: Camilo approves in the CRM, which copies the
 * payload into business_details.
 *
 * Secrets (Vercel env): SUPABASE_SERVICE_ROLE, CLAIM_TOKEN_SECRET, ZOHO_APP_PASSWORD.
 */

const crypto = require("crypto");
const nodemailer = require("nodemailer");

const REST = "https://qehxqhgpypublcqxocgt.supabase.co/rest/v1";
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

function sb(path, opts) {
  const key = process.env.SUPABASE_SERVICE_ROLE;
  return fetch(REST + path, Object.assign({}, opts, {
    headers: Object.assign({
      apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json"
    }, (opts && opts.headers) || {})
  }));
}
function clean(v, max) {
  return String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max || 300);
}
function cleanMultiline(v, max) {
  return String(v == null ? "" : v).replace(/\r\n/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim().slice(0, max || 1500);
}
function safeUrl(v, max) {
  v = clean(v, max || 400);
  return /^https?:\/\//i.test(v) ? v : "";
}
function validDate(d) {
  d = clean(d, 20);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return "";
  const t = new Date(d + "T00:00:00");
  return (!isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d) ? d : "";
}
function hhmm(v) {
  v = clean(v, 5);
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : "";
}
function cleanHours(h) {
  if (!h || typeof h !== "object") return null;
  const out = {}; let any = false;
  for (const d of DAYS) {
    const v = h[d];
    if (!v || typeof v !== "object") continue;
    if (v.closed) { out[d] = { closed: true }; any = true; continue; }
    const open = hhmm(v.open), close = hhmm(v.close);
    if (open && close) { out[d] = { open: open, close: close }; any = true; }
  }
  if (h.note) out.note = clean(h.note, 160);
  return any || out.note ? out : null;
}
function verifyToken(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 4) return null;
  const [claimId, businessId, exp, sig] = parts;
  const payload = claimId + "." + businessId + "." + exp;
  const want = crypto.createHmac("sha256", process.env.CLAIM_TOKEN_SECRET || "").update(payload).digest();
  const wantB64 = want.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const a = Buffer.from(sig), c = Buffer.from(wantB64);
  if (a.length !== c.length || !crypto.timingSafeEqual(a, c)) return null;
  if (Number(exp) < Date.now()) return null;
  return { claimId, businessId };
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "Method not allowed" }); return; }
  const b = req.body || {};
  if (clean(b.company, 100)) { res.status(200).json({ success: true }); return; }

  const tok = verifyToken(b.token);
  if (!tok) { res.status(401).json({ error: "Your session expired. Please verify your email again." }); return; }

  try {
    const r = await sb("/business_claims?select=*&id=eq." + tok.claimId + "&limit=1");
    const rows = r.ok ? await r.json() : [];
    if (!rows.length) { res.status(400).json({ error: "Claim not found." }); return; }
    const c = rows[0];
    if (!["approved", "email_verified"].includes(c.status)) {
      res.status(403).json({ error: "This claim hasn't been verified." }); return;
    }

    const payload = {
      about: cleanMultiline(b.about, 1500),
      hours: cleanHours(b.hours),
      phone_override: clean(b.phone, 40),
      website_override: safeUrl(b.website, 400),
      socials: {
        facebook: safeUrl(b.facebook, 300),
        instagram: safeUrl(b.instagram, 300)
      },
      offer_text: clean(b.offer_text, 300),
      offer_start: validDate(b.offer_start),
      offer_end: validDate(b.offer_end)
    };
    // drop empties so a submission of nothing is obvious
    if (!payload.socials.facebook && !payload.socials.instagram) payload.socials = null;
    const hasContent = payload.about || payload.hours || payload.phone_override ||
      payload.website_override || payload.socials || payload.offer_text;
    if (!hasContent) { res.status(400).json({ error: "Add at least one detail before submitting." }); return; }

    const ins = await sb("/business_detail_submissions", {
      method: "POST", headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        claim_id: c.id,
        business_id: c.business_id,
        match_key: c.match_key,
        payload: payload,
        status: "pending"
      })
    });
    if (!ins.ok) { const t = await ins.text(); res.status(502).json({ error: "Could not save your details", detail: t.slice(0, 160) }); return; }

    // notify Camilo (best-effort, never blocks the owner's success)
    try {
      const transporter = nodemailer.createTransport({
        host: "smtp.zohocloud.ca", port: 587, secure: false,
        auth: { user: "contact@ourairdrie.ca", pass: process.env.ZOHO_APP_PASSWORD }
      });
      await transporter.sendMail({
        from: '"Our Airdrie" <contact@ourairdrie.ca>',
        to: process.env.OWNER_EMAIL || "camilocamaes@gmail.com",
        replyTo: c.claimant_email,
        subject: "🏷️ Listing edit to review: " + c.biz_name_snap,
        html: `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:15px;color:#173445;">
          <p><strong>${c.claimant_name}</strong> (${c.claimant_email}) submitted details for <strong>${c.biz_name_snap}</strong>.</p>
          <p>Claim status: <strong>${c.status}</strong> (${c.method}).</p>
          <p>Review and publish in the CRM: claims.html.</p>
        </div>`
      });
    } catch (e) {}

    res.status(200).json({ success: true, status: c.status });
  } catch (err) {
    res.status(500).json({ error: "Submit failed", message: err.message });
  }
};
