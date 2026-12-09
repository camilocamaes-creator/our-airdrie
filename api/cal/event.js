/* Vercel serverless function: per-event calendar file for ourairdrie.ca.
 *
 *   GET /cal/event/<id>.ics   (rewritten to /api/cal/event?id=<id> by vercel.json)
 *
 * Returns a real iCalendar file for one event, served with
 *   Content-Type: text/calendar; charset=utf-8
 *   Content-Disposition: inline
 * so iOS Safari shows its native "Add to Calendar" screen instead of downloading
 * a file the visitor has to open. Desktop browsers still save/import it.
 *
 * Why serverless (not a pre-built static file): events change every day and there
 * are hundreds of them, so generating on demand keeps it always current and avoids
 * committing hundreds of files. Pickup calendars, a fixed per-neighbourhood
 * schedule, stay as static files (waste/ics/, rebuilt by the daily refresh).
 *
 * Click tracking lives in go.js (the /cal/go redirect), not here, so calendar
 * apps re-fetching a subscribed file never inflate the counts.
 *
 * Event data is public, so this uses the public anon key. No service_role here.
 */
const { fetchEvent, buildIcs } = require("./_shared");

module.exports = async function handler(req, res) {
  try {
    const id = String((req.query && req.query.id) || "").replace(/[^0-9]/g, "");
    if (!id) { res.status(400).send("Missing event id"); return; }
    const e = await fetchEvent(id);
    if (!e) { res.status(404).send("Event not found"); return; }
    const ics = buildIcs(e);
    if (!ics) { res.status(422).send("Event has no valid date"); return; }

    res.setHeader("Content-Type", "text/calendar; charset=utf-8");
    res.setHeader("Content-Disposition", "inline; filename=\"airdrie-event-" + e.id + ".ics\"");
    res.setHeader("Cache-Control", "public, max-age=900, s-maxage=900");
    res.status(200).send(ics);
  } catch (err) {
    res.status(500).send("Calendar error");
  }
};
