/* Vercel serverless function: tracked redirect for featured-business ("sponsor")
 * links on ourairdrie.ca.
 *
 *   GET /go/sponsor/<business_id>?s=<source>
 *     source: home | email | directory  (where the click came from)
 *
 * Every "Visit website" / Featured link across the homepage, the Monday & Friday
 * emails and the directory points here. We look the business up in sponsors.json
 * (the same file the site + newsletters read), log the click into the
 * `interactions` table (interaction_type "sponsor_click", value
 * "<business_id>:<source>"), then 302 to the business's real URL. Logging here
 * (not on the page) keeps counts honest and lets us bill/report per business.
 *
 * Routed via vercel.json: /go/sponsor/:id  ->  /api/go-sponsor?id=:id  (the ?s=
 * source query is preserved by the rewrite). Only the PUBLIC anon key is used.
 */
const SUPABASE_BASE = "https://qehxqhgpypublcqxocgt.supabase.co/rest/v1";
const ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFlaHhxaGdweXB1YmxjcXhvY2d0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODIzMDM4MDUsImV4cCI6MjA5Nzg3OTgwNX0.sj8mCISeMRHqSP-6nOgMtuzn8segvXiD4BccVDXB8jA";
const SITE = "https://www.ourairdrie.ca";

function see(res, url) { res.statusCode = 302; res.setHeader("Location", url); res.setHeader("Cache-Control", "no-store"); res.end(); }

// Mirror the site's sponsor URL validation (web-chrome / bundle _sponsorFields).
function cleanUrl(raw) {
  let u = String(raw || "").trim();
  if (!u || /\s/.test(u)) return "";
  if (/@/.test(u) && !/^https?:\/\//i.test(u)) return "";
  if (/^(na|n\/a|n\.a\.?|none|nil|tbd|tba|undefined|null|pending|unknown|under[-\s]?construction|coming[-\s]?soon)$/i.test(u)) return "";
  if (!/^https?:\/\//i.test(u)) u = "https://" + u;
  let pu; try { pu = new URL(u); } catch (e) { return ""; }
  if (pu.username || pu.password) return "";
  const host = pu.hostname;
  if (!host || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) return "";
  return u;
}

// Bots, link scanners and email-security prefetchers that must not inflate counts.
const BOT_RE = /bot|crawl|spider|slurp|preview|scan|fetch|monitor|validator|proofpoint|mimecast|barracuda|microsoft office|outlook|googleimageproxy|facebookexternalhit|whatsapp|telegrambot|headless|python-requests|curl|wget|axios|node-fetch|go-http/i;

function countable(req) {
  const m = String((req && req.method) || "GET").toUpperCase();
  if (m !== "GET") return false; // HEAD/OPTIONS prefetches don't count
  const ua = (req.headers && req.headers["user-agent"]) || "";
  if (!ua || BOT_RE.test(ua)) return false;
  return true;
}

async function logClick(id, source) {
  try {
    const r = await fetch(`${SUPABASE_BASE}/interactions`, {
      method: "POST",
      headers: { apikey: ANON_KEY, Authorization: "Bearer " + ANON_KEY, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ interaction_type: "sponsor_click", value: id + ":" + source, session_id: "go-sponsor" })
    });
    if (!r.ok) console.error("go-sponsor: interaction insert failed", r.status, (await r.text()).slice(0, 200));
  } catch (e) { /* never block the redirect on a logging failure */ }
}

module.exports = async function handler(req, res) {
  try {
    const q = req.query || {};
    const id = String(q.id || "").trim();
    let source = String(q.s || "other").toLowerCase().replace(/[^a-z]/g, "");
    if (["home", "email", "directory"].indexOf(source) < 0) source = "other";
    if (!id) return see(res, SITE + "/advertise");

    // Resolve the destination from sponsors.json (same file the site reads).
    let dest = "";
    try {
      const r = await fetch(SITE + "/sponsors.json", { headers: { "Cache-Control": "no-cache" } });
      if (r.ok) {
        const j = await r.json();
        const list = (j && j.sponsors) || [];
        const match = list.find(s => s && s.business_id != null && String(s.business_id).trim() === id);
        if (match) dest = cleanUrl(match.url);
      }
    } catch (e) { /* fall through to advertise page */ }

    if (countable(req)) await logClick(id, source);
    return see(res, dest || (SITE + "/advertise"));
  } catch (err) {
    res.statusCode = 302; res.setHeader("Location", SITE); res.end();
  }
};
