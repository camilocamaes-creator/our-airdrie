/* Vercel serverless function: start a business-listing claim for ourairdrie.ca.
 *
 * Flow: the claim modal on a business page POSTs { business_id, name, email,
 * phone? }. We look up the business with the SERVICE ROLE, decide whether the
 * email domain matches the business website domain, generate a 6-digit code,
 * store only a salted hash of it (never plaintext) with a 15-minute expiry, and
 * email the code to the address the owner typed. Nothing is approved here.
 *
 * Secrets (Vercel env, never inlined, never in the repo):
 *   SUPABASE_SERVICE_ROLE  - service-role key, writes the RLS-protected claim row
 *   CLAIM_TOKEN_SECRET     - salts the code hash (and signs tokens elsewhere)
 *   ZOHO_APP_PASSWORD      - SMTP password for the code email
 *
 * Spam protection mirrors submit-event.js: honeypot + time-trap + a per-email
 * per-business rate limit enforced in the database (survives cold starts).
 */

const crypto = require("crypto");
const nodemailer = require("nodemailer");

const REST = "https://qehxqhgpypublcqxocgt.supabase.co/rest/v1";
const MIN_FILL_MS = 1500;
const CODE_TTL_MS = 15 * 60 * 1000;
const MAX_PER_HOUR = 5;
// domains that never count as proof of ownership even if they match
const FREE_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "ymail.com", "outlook.com",
  "hotmail.com", "live.com", "icloud.com", "me.com", "aol.com", "proton.me",
  "protonmail.com", "shaw.ca", "telus.net", "gmx.com",
  "facebook.com", "instagram.com", "linktr.ee", "wixsite.com"
]);

function clean(v, max) {
  return String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max || 300);
}
function validEmail(e) {
  e = String(e || "");
  return e.length <= 180 && /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(e);
}
function hostOf(u) {
  try {
    if (!/^https?:\/\//i.test(u)) u = "http://" + u;
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  } catch (e) { return ""; }
}
function sb(path, opts) {
  const key = process.env.SUPABASE_SERVICE_ROLE;
  return fetch(REST + path, Object.assign({}, opts, {
    headers: Object.assign({
      apikey: key,
      Authorization: "Bearer " + key,
      "Content-Type": "application/json"
    }, (opts && opts.headers) || {})
  }));
}
function hashCode(code, claimId) {
  return crypto.createHash("sha256")
    .update(code + "." + claimId + "." + (process.env.CLAIM_TOKEN_SECRET || ""))
    .digest("hex");
}
function codeEmailHtml(code, bizName) {
  return `
  <div style="background:#fbf7f0;padding:32px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <div style="max-width:480px;margin:0 auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #eae2d3;">
      <div style="background:#173445;padding:26px 28px;">
        <span style="color:#fff;font-size:20px;font-weight:700;">Our<span style="color:#e07a4f;">Airdrie</span></span>
      </div>
      <div style="padding:28px;">
        <h1 style="color:#173445;font-size:21px;margin:0 0 12px;">Your verification code</h1>
        <p style="color:#2b2b2b;font-size:15px;line-height:1.6;margin:0 0 18px;">Enter this code on Our Airdrie to confirm you're claiming the listing for <strong>${bizName}</strong>.</p>
        <div style="font-size:34px;font-weight:700;letter-spacing:10px;color:#173445;background:#fbf4ea;border:1px solid #f0e3cf;border-radius:10px;padding:16px;text-align:center;margin:0 0 18px;">${code}</div>
        <p style="color:#6b7672;font-size:13.5px;line-height:1.6;margin:0;">The code expires in 15 minutes. If you didn't request this, you can ignore this email, no listing will change.</p>
      </div>
      <div style="background:#f3ece0;padding:16px 28px;text-align:center;">
        <span style="color:#6b7672;font-size:12px;">Our Airdrie - an independent community project for Airdrie, AB</span>
      </div>
    </div>
  </div>`;
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "Method not allowed" }); return; }
  const b = req.body || {};

  // 1) honeypot
  if (clean(b.company, 100)) { res.status(200).json({ success: true }); return; }
  // 2) time-trap (only if the form sent a timestamp)
  if (b.ts) {
    const dt = Date.now() - Number(b.ts || 0);
    if (isNaN(dt) || dt < MIN_FILL_MS) { res.status(200).json({ success: true }); return; }
  }

  const businessId = parseInt(b.business_id, 10);
  const name = clean(b.name, 120);
  const email = clean(b.email, 180).toLowerCase();
  const phone = clean(b.phone, 40);
  if (!businessId || !name || !validEmail(email)) {
    res.status(400).json({ error: "Please enter your name and a valid email." });
    return;
  }

  try {
    // look up the business
    const bizRes = await sb("/businesses?select=id,name,address,website&id=eq." + businessId + "&limit=1");
    if (!bizRes.ok) { res.status(502).json({ error: "Lookup failed" }); return; }
    const rows = await bizRes.json();
    if (!rows.length) { res.status(404).json({ error: "We couldn't find that listing." }); return; }
    const biz = rows[0];

    // rate limit: claims for this email+business in the last hour
    const since = new Date(Date.now() - 3600 * 1000).toISOString();
    const cntRes = await sb(
      "/business_claims?select=id&business_id=eq." + businessId +
      "&claimant_email=eq." + encodeURIComponent(email) +
      "&created_at=gt." + encodeURIComponent(since),
      { headers: { Prefer: "count=exact", Range: "0-0" } }
    );
    const cr = cntRes.headers.get("content-range") || "";
    const total = parseInt((cr.split("/")[1] || "0"), 10) || 0;
    if (total >= MAX_PER_HOUR) {
      res.status(429).json({ error: "Too many attempts. Please try again in an hour." });
      return;
    }

    // domain match?
    const siteHost = hostOf(biz.website || "");
    const emailDomain = email.split("@")[1] || "";
    const method = (siteHost && emailDomain === siteHost && !FREE_DOMAINS.has(siteHost))
      ? "domain_match" : "manual";

    const matchKey = (String(biz.name || "").toLowerCase().trim()) + "|" +
                     (String(biz.address || "").toLowerCase().trim());
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const claimId = crypto.randomUUID();

    const ins = await sb("/business_claims", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        id: claimId,
        business_id: businessId,
        match_key: matchKey,
        biz_name_snap: biz.name,
        biz_addr_snap: biz.address || null,
        claimant_name: name,
        claimant_email: email,
        claimant_phone: phone || null,
        method: method,
        status: "pending_verification",
        code_hash: hashCode(code, claimId),
        code_expires_at: new Date(Date.now() + CODE_TTL_MS).toISOString(),
        attempts: 0
      })
    });
    if (!ins.ok) { const t = await ins.text(); res.status(502).json({ error: "Could not start claim", detail: t.slice(0, 160) }); return; }

    // email the code
    try {
      const transporter = nodemailer.createTransport({
        host: "smtp.zohocloud.ca", port: 587, secure: false,
        auth: { user: "contact@ourairdrie.ca", pass: process.env.ZOHO_APP_PASSWORD }
      });
      await transporter.sendMail({
        from: '"Our Airdrie" <contact@ourairdrie.ca>',
        to: email,
        subject: "Your Our Airdrie verification code: " + code,
        html: codeEmailHtml(code, biz.name)
      });
    } catch (mailErr) {
      res.status(502).json({ error: "We couldn't send the code. Please check the email address and try again." });
      return;
    }

    res.status(200).json({ success: true, claim_id: claimId });
  } catch (err) {
    res.status(500).json({ error: "Claim failed", message: err.message });
  }
};
