/*
 * Our Airdrie - one-tap unsubscribe endpoint.
 *
 *   GET  /unsubscribe?t=<token>   -> records the unsubscribe, shows a branded page
 *   POST /unsubscribe?t=<token>   -> RFC 8058 one-click (Gmail/Outlook button), records, 200
 *
 * The token is an AES-256-GCM encryption of the subscriber's lowercased email
 * (iv|tag|ciphertext, base64url). No raw email in the URL; a tampered token fails
 * to decrypt. Must match newsletter/unsub-token.js exactly.
 *
 * Suppression is written to Supabase (form_submissions, form_type='unsubscribe');
 * the newsletter senders union those emails into their suppression list, so an
 * unsubscribe takes effect on the next send. Idempotent: tapping twice is harmless.
 *
 * Secrets (Vercel env): UNSUB_TOKEN_SECRET, SUPABASE_SERVICE_ROLE.
 */
const crypto = require("crypto");

const SUPA = "https://qehxqhgpypublcqxocgt.supabase.co/rest/v1";
const SITE = "https://www.ourairdrie.ca";
const FROM_EMAIL = "contact@ourairdrie.ca";
const AAD = Buffer.from("oa-unsub-v1");

function unb64url(s) { s = String(s || "").replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return Buffer.from(s, "base64"); }
function verify(token) {
  try {
    const secret = (process.env.UNSUB_TOKEN_SECRET || "").trim();
    const raw = unb64url(token);
    if (raw.length < 12 + 16 + 1) return null;
    const key = crypto.createHash("sha256").update(secret).digest();
    const iv = raw.subarray(0, 12), tag = raw.subarray(12, 28), ct = raw.subarray(28);
    const d = crypto.createDecipheriv("aes-256-gcm", key, iv);
    d.setAAD(AAD);
    d.setAuthTag(tag);
    const email = Buffer.concat([d.update(ct), d.final()]).toString("utf8").toLowerCase().trim();
    return /.+@.+\..+/.test(email) ? email : null;
  } catch (_) { return null; }
}

async function supa(pathAndQuery, opts) {
  const key = process.env.SUPABASE_SERVICE_ROLE;
  return fetch(SUPA + pathAndQuery, Object.assign({}, opts, {
    headers: Object.assign({ apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" }, (opts && opts.headers) || {})
  }));
}

// Record the unsubscribe once (no duplicate rows on repeat taps). Never throws.
async function recordUnsub(email) {
  try {
    const q = `/form_submissions?form_type=eq.unsubscribe&payload->>email=eq.${encodeURIComponent(email)}&select=id&limit=1`;
    const r = await supa(q, { method: "GET" });
    const rows = r.ok ? await r.json() : [];
    if (Array.isArray(rows) && rows.length) return true; // already suppressed
    await supa("/form_submissions", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ form_type: "unsubscribe", payload: { email, via: "one-tap", ts: new Date().toISOString() } })
    });
    return true;
  } catch (_) { return false; }
}

function page({ title, heading, body, showResub }) {
  const resub = showResub
    ? `<p style="margin:22px 0 0;font-size:15px;line-height:1.6;color:#5c6b75">Changed your mind? <a href="${SITE}/subscribe" style="color:#e07a4f;font-weight:700;text-decoration:none">Sign up again</a>.</p>`
    : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${title} | Our Airdrie</title>
<style>body{margin:0;background:#fbf7f0;font-family:Arial,Helvetica,sans-serif;color:#173445}.wrap{max-width:560px;margin:0 auto;padding:64px 22px}.card{background:#fff;border:1px solid #eae2d3;border-radius:16px;padding:40px 34px;text-align:center}h1{font-family:Georgia,'Times New Roman',serif;font-size:30px;line-height:1.15;margin:0 0 14px;color:#173445}p{font-size:16px;line-height:1.65;color:#33403c;margin:0 0 12px}.brand{font-family:Georgia,serif;font-size:20px;font-weight:700;color:#173445;margin:0 0 26px}.brand span{color:#e07a4f}.btn{display:inline-block;margin-top:22px;background:#173445;color:#fff;text-decoration:none;border-radius:10px;padding:13px 22px;font-size:15px;font-weight:700}
@media (max-width:440px){.wrap{padding:44px 16px}.card{padding:30px 22px}h1{font-size:25px}}</style>
</head><body><div class="wrap"><div class="card">
<p class="brand">Our<span>Airdrie</span></p>
<h1>${heading}</h1>
${body}
${resub}
<a class="btn" href="${SITE}/events">See what's on in Airdrie</a>
</div></div></body></html>`;
}

module.exports = async function handler(req, res) {
  const token = (req.query && (req.query.t || req.query.token)) || "";
  const email = verify(token);

  // One-click (RFC 8058): record and return 200 with no interaction.
  if (req.method === "POST") {
    if (email) await recordUnsub(email);
    res.status(200).send("OK");
    return;
  }

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  if (!email) {
    res.status(200).send(page({
      title: "Unsubscribe",
      heading: "We couldn't read that link",
      body: `<p>That unsubscribe link looks incomplete or expired. You can email <a href="mailto:${FROM_EMAIL}?subject=Unsubscribe" style="color:#e07a4f;font-weight:700;text-decoration:none">${FROM_EMAIL}</a> and we'll take care of it right away.</p>`,
      showResub: false
    }));
    return;
  }
  await recordUnsub(email);
  res.status(200).send(page({
    title: "Unsubscribed",
    heading: "You're unsubscribed",
    body: `<p>Done. You won't get any more Our Airdrie emails. No hard feelings, and thanks for giving it a try.</p>`,
    showResub: true
  }));
};
