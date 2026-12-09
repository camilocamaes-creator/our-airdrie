/* Vercel serverless function: tracked calendar redirect for ourairdrie.ca.
 *
 *   GET /cal/go?c=<channel>&id=<eventId>           (one-off event add)
 *   GET /cal/go?c=pickup-<channel>&z=<zone>&a=<area>  (pickup feed subscribe)
 *
 * channel: auto | apple | google | outlook | ics  (auto picks by User-Agent)
 *
 * Every calendar button on the site points here. We log which calendar the
 * visitor chose into the `interactions` table, then 302 to the real target
 * (the .ics file, a Google/Outlook deeplink, or a webcal subscribe URL). Doing
 * the tracking here (not in event.js) means a calendar app re-polling a
 * subscribed feed never inflates the click counts.
 */
const { SITE, fetchEvent, googleUrl, outlookUrl, logInteraction } = require("./_shared");

function bestFor(ua) {
  ua = ua || "";
  if (/iPhone|iPad|iPod/.test(ua)) return "apple";
  if (/Macintosh|Mac OS X/.test(ua) && /Safari/.test(ua) && !/Chrome|CriOS|Chromium|Edg|Android/.test(ua)) return "apple";
  if (/Android/.test(ua)) return "google";
  return "google";
}
function see(res, url) { res.statusCode = 302; res.setHeader("Location", url); res.setHeader("Cache-Control", "no-store"); res.end(); }
function bad(res, msg) { res.statusCode = 400; res.end(msg || "Bad request"); }

module.exports = async function handler(req, res) {
  try {
    const q = req.query || {};
    const ua = (req.headers && req.headers["user-agent"]) || "";
    const host = (req.headers && req.headers["host"]) || "";
    let c = String(q.c || "auto").toLowerCase();

    // ---------- pickup feed subscribe ----------
    if (c.indexOf("pickup") === 0) {
      const z = String(q.z || "").toUpperCase();
      const a = String(q.a || "");
      if (!/^CZ\d{3}$/.test(z) || !/^Area[12]$/.test(a)) return bad(res, "Bad pickup feed");
      let ch = c.replace(/^pickup-?/, "") || "auto";
      if (ch === "auto") ch = bestFor(ua);
      const webcal = "webcal://www.ourairdrie.ca/waste/ics/" + z + "-" + a + ".ics";
      const https = "https://www.ourairdrie.ca/waste/ics/" + z + "-" + a + ".ics";
      let target;
      if (ch === "apple") target = webcal;
      else if (ch === "outlook") target = "https://outlook.live.com/calendar/0/addfromweb?url=" + encodeURIComponent(https) + "&name=" + encodeURIComponent("Airdrie pickup");
      else { ch = "google"; target = "https://calendar.google.com/calendar/r?cid=" + encodeURIComponent(webcal); }
      await logInteraction("calendar_add", ch + ":pickup:" + z + "-" + a);
      return see(res, target);
    }

    // ---------- one-off event add ----------
    const id = String(q.id || "").replace(/[^0-9]/g, "");
    if (!id) return bad(res, "Missing event id");
    let ch = c;
    if (ch === "auto") ch = bestFor(ua);

    let target;
    if (ch === "apple" || ch === "ics") {
      target = SITE + "/cal/event/" + id + ".ics";
    } else {
      const e = await fetchEvent(id);
      if (!e) { res.statusCode = 404; res.end("Event not found"); return; }
      if (ch === "outlook") target = outlookUrl(e, host);
      else { ch = "google"; target = googleUrl(e); }
    }
    await logInteraction("calendar_add", ch + ":event:" + id);
    return see(res, target);
  } catch (err) {
    // On any failure, fall back to the site rather than a dead end.
    res.statusCode = 302; res.setHeader("Location", SITE); res.end();
  }
};
