/*
 * Event shortlink resolver. /e/<id> (rewrite) and old /?event=<id> links come
 * here; we look up the event and 301 to the canonical /events/<slug> page so a
 * link never breaks when an event's name changes. Falls back to /events.
 * Slug logic is kept identical to newsletter/web-events.js slugFor().
 */
const { fetchEvent } = require("./cal/_shared");

function slugify(s) {
  return String(s || "event").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/g, "") || "event";
}

module.exports = async (req, res) => {
  const q = req.query || {};
  const id = String(q.id || q.event || "").trim();
  if (!/^\d+$/.test(id)) { res.statusCode = 302; res.setHeader("Location", "/events"); return res.end(); }
  try {
    const e = await fetchEvent(id);
    if (e && e.name != null) {
      res.statusCode = 301;
      res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=86400");
      res.setHeader("Location", "/events/" + slugify(e.name) + "-" + e.id);
      return res.end();
    }
  } catch (_) {}
  res.statusCode = 302;
  res.setHeader("Location", "/events");
  res.end();
};
