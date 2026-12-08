/* Vercel serverless function: verify a claim code for ourairdrie.ca.
 *
 * The claim modal POSTs { claim_id, code }. We check the salted hash, the
 * 15-minute expiry, and an attempt cap, all with the SERVICE ROLE. On success
 * the claim's email is confirmed: a domain-matched claim is auto-approved
 * (ownership), a manual claim moves to email_verified for Camilo's review.
 * Either way we return a short-lived signed token so the owner can submit
 * details in the same visit; publishing those details still needs CRM approval.
 *
 * Secrets (Vercel env): SUPABASE_SERVICE_ROLE, CLAIM_TOKEN_SECRET.
 */

const crypto = require("crypto");

const REST = "https://qehxqhgpypublcqxocgt.supabase.co/rest/v1";
const MAX_ATTEMPTS = 5;
const TOKEN_TTL_MS = 30 * 60 * 1000;

function sb(path, opts) {
  const key = process.env.SUPABASE_SERVICE_ROLE;
  return fetch(REST + path, Object.assign({}, opts, {
    headers: Object.assign({
      apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json"
    }, (opts && opts.headers) || {})
  }));
}
function hashCode(code, claimId) {
  return crypto.createHash("sha256")
    .update(code + "." + claimId + "." + (process.env.CLAIM_TOKEN_SECRET || ""))
    .digest("hex");
}
function b64url(buf) {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function signToken(claimId, businessId) {
  const exp = Date.now() + TOKEN_TTL_MS;
  const payload = claimId + "." + businessId + "." + exp;
  const sig = b64url(crypto.createHmac("sha256", process.env.CLAIM_TOKEN_SECRET || "").update(payload).digest());
  return payload + "." + sig;
}
function timingSafeEq(a, b) {
  const ab = Buffer.from(String(a)); const bb = Buffer.from(String(b));
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "Method not allowed" }); return; }
  const b = req.body || {};
  const claimId = String(b.claim_id || "").trim();
  const code = String(b.code || "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(claimId) || !/^\d{6}$/.test(code)) {
    res.status(400).json({ error: "Enter the 6-digit code from your email." });
    return;
  }

  try {
    const r = await sb("/business_claims?select=*&id=eq." + claimId + "&limit=1");
    if (!r.ok) { res.status(502).json({ error: "Verify failed" }); return; }
    const rows = await r.json();
    if (!rows.length) { res.status(400).json({ error: "That code is no longer valid. Please start again." }); return; }
    const c = rows[0];

    if (c.status === "rejected") { res.status(403).json({ error: "This claim can't be verified. Please contact us." }); return; }
    if (c.attempts >= MAX_ATTEMPTS) { res.status(429).json({ error: "Too many attempts. Please start the claim again." }); return; }
    if (!c.code_expires_at || new Date(c.code_expires_at).getTime() < Date.now()) {
      res.status(400).json({ error: "That code has expired. Please start again." }); return;
    }

    if (!c.code_hash || !timingSafeEq(hashCode(code, claimId), c.code_hash)) {
      await sb("/business_claims?id=eq." + claimId, {
        method: "PATCH", headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ attempts: (c.attempts || 0) + 1 })
      });
      const left = Math.max(0, MAX_ATTEMPTS - ((c.attempts || 0) + 1));
      res.status(400).json({ error: "That code doesn't match." + (left ? " " + left + " tries left." : " Please start again.") });
      return;
    }

    const newStatus = c.method === "domain_match" ? "approved" : "email_verified";
    await sb("/business_claims?id=eq." + claimId, {
      method: "PATCH", headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        status: newStatus,
        verified_at: new Date().toISOString(),
        decided_at: c.method === "domain_match" ? new Date().toISOString() : null,
        decided_by: c.method === "domain_match" ? "auto:domain_match" : null
      })
    });

    res.status(200).json({
      success: true,
      status: newStatus,
      business_id: c.business_id,
      token: signToken(claimId, c.business_id)
    });
  } catch (err) {
    res.status(500).json({ error: "Verify failed", message: err.message });
  }
};
