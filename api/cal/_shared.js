/* Shared calendar helpers for the ourairdrie.ca /cal/* serverless functions.
 * One source of truth for fetching an event, working out its start/end, and
 * building the iCalendar body + the Google / Outlook deeplinks, so event.js
 * (the .ics file) and go.js (the tracked redirect) can never disagree.
 */
const SUPABASE_BASE = "https://qehxqhgpypublcqxocgt.supabase.co/rest/v1";
const ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFlaHhxaGdweXB1YmxjcXhvY2d0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODIzMDM4MDUsImV4cCI6MjA5Nzg3OTgwNX0.sj8mCISeMRHqSP-6nOgMtuzn8segvXiD4BccVDXB8jA";
const TZID = "America/Edmonton";
const SITE = "https://www.ourairdrie.ca";

function pad(n) { return String(n).padStart(2, "0"); }
function esc(s) {
  return String(s == null ? "" : s)
    .replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}
function fold(line) {
  if (line.length <= 73) return line;
  let out = line.slice(0, 73), rest = line.slice(73);
  while (rest.length > 72) { out += "\r\n " + rest.slice(0, 72); rest = rest.slice(72); }
  return out + "\r\n " + rest;
}
function utcStamp(d) {
  return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + "T" +
    pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + "Z";
}
function localStamp(y, mo, da, h, mi) { return y + pad(mo) + pad(da) + "T" + pad(h) + pad(mi) + "00"; }
function dateOnly(y, mo, da) { return y + pad(mo) + pad(da); }

const VTIMEZONE = [
  "BEGIN:VTIMEZONE", "TZID:America/Edmonton",
  "BEGIN:DAYLIGHT", "TZOFFSETFROM:-0700", "TZOFFSETTO:-0600", "TZNAME:MDT",
  "DTSTART:19700308T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "END:DAYLIGHT",
  "BEGIN:STANDARD", "TZOFFSETFROM:-0600", "TZOFFSETTO:-0700", "TZNAME:MST",
  "DTSTART:19701101T020000", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", "END:STANDARD",
  "END:VTIMEZONE"
];

function parseTime(t) {
  if (!t) return null;
  const s = String(t);
  if (/all\s*day|tbd|various|see |check /i.test(s) && !/\d/.test(s)) return null;
  const m = s.match(/(\d{1,2})(?::(\d{2}))?\s*([AaPp]\.?\s*[Mm])?/);
  if (!m) return null;
  let h = +m[1]; const mi = m[2] ? +m[2] : 0;
  let mer = m[3] ? m[3].replace(/[.\s]/g, "").toLowerCase() : "";
  if (!mer) { const all = s.match(/[AaPp]\.?\s*[Mm]/g); if (all) mer = all[all.length - 1].replace(/[.\s]/g, "").toLowerCase(); }
  if (mer === "pm" && h !== 12) h += 12;
  if (mer === "am" && h === 12) h = 0;
  if (h > 23 || mi > 59) return null;
  return { h, m: mi };
}
function parseEndTime(t) {
  if (!t) return null;
  const parts = String(t).split(/\s*(?:-|\u2013|\u2014|to)\s*/i);
  if (parts.length < 2) return null;
  return parseTime(parts[1]);
}

async function fetchEvent(id) {
  const clean = String(id || "").replace(/[^0-9]/g, "");
  if (!clean) return null;
  const r = await fetch(`${SUPABASE_BASE}/events?id=eq.${clean}&select=id,name,event_date,event_time,venue,address,description,url,organizer&limit=1`,
    { headers: { apikey: ANON_KEY, Authorization: "Bearer " + ANON_KEY } });
  if (!r.ok) return null;
  const rows = await r.json();
  return (Array.isArray(rows) && rows[0]) || null;
}

async function fetchBusiness(id) {
  const clean = String(id || "").replace(/[^0-9]/g, "");
  if (!clean) return null;
  const r = await fetch(`${SUPABASE_BASE}/businesses?id=eq.${clean}&select=id,name,category,address,phone,website&limit=1`,
    { headers: { apikey: ANON_KEY, Authorization: "Bearer " + ANON_KEY } });
  if (!r.ok) return null;
  const rows = await r.json();
  return (Array.isArray(rows) && rows[0]) || null;
}

// Resolve an event's start/end into the pieces every output format needs.
function resolveTimes(e) {
  const [y, mo, da] = String(e.event_date).split("-").map(Number);
  if (!y || !mo || !da) return null;
  const start = parseTime(e.event_time);
  if (!start) {
    const d2 = new Date(Date.UTC(y, mo - 1, da + 1));
    return { allDay: true, y, mo, da, endY: d2.getUTCFullYear(), endMo: d2.getUTCMonth() + 1, endDa: d2.getUTCDate() };
  }
  let end = parseEndTime(e.event_time);
  let eh = end ? end.h : start.h + 2, em = end ? end.m : start.m;
  let endY = y, endMo = mo, endDa = da;
  if (eh >= 24) { const d2 = new Date(Date.UTC(y, mo - 1, da + 1)); endY = d2.getUTCFullYear(); endMo = d2.getUTCMonth() + 1; endDa = d2.getUTCDate(); eh -= 24; }
  return { allDay: false, y, mo, da, sh: start.h, sm: start.m, endY, endMo, endDa, eh, em };
}

function locationOf(e) { return [e.venue, e.address].filter(Boolean).join(", "); }
function pageUrlOf(e) { return SITE + "/e/" + e.id; } // stable shortlink; /api/e 301s to /events/<slug>
function descriptionOf(e) {
  const parts = [];
  if (e.description) parts.push(String(e.description).trim());
  if (e.organizer) parts.push("Organizer: " + e.organizer);
  parts.push("Details: " + pageUrlOf(e));
  return parts.join("\n\n");
}

function buildIcs(e) {
  const t = resolveTimes(e);
  if (!t) return null;
  let dtStart, dtEnd;
  if (t.allDay) {
    dtStart = "DTSTART;VALUE=DATE:" + dateOnly(t.y, t.mo, t.da);
    dtEnd = "DTEND;VALUE=DATE:" + dateOnly(t.endY, t.endMo, t.endDa);
  } else {
    dtStart = "DTSTART;TZID=" + TZID + ":" + localStamp(t.y, t.mo, t.da, t.sh, t.sm);
    dtEnd = "DTEND;TZID=" + TZID + ":" + localStamp(t.endY, t.endMo, t.endDa, t.eh, t.em);
  }
  const loc = locationOf(e), desc = descriptionOf(e), pageUrl = pageUrlOf(e);
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Our Airdrie//Events//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  if (!t.allDay) lines.push(...VTIMEZONE);
  lines.push("BEGIN:VEVENT", "UID:oa-event-" + e.id + "@ourairdrie.ca", "DTSTAMP:" + utcStamp(new Date()),
    dtStart, dtEnd, "SUMMARY:" + esc(e.name), "URL:" + esc(pageUrl));
  if (loc) lines.push("LOCATION:" + esc(loc));
  if (desc) lines.push("DESCRIPTION:" + esc(desc));
  // All-day events have no start time, so "1 hour before" would fire at 11 PM the
  // night before. Remind at 9 AM on the day instead (PT9H after the midnight start).
  const alarmTrigger = t.allDay ? "TRIGGER:PT9H" : "TRIGGER:-PT1H";
  const alarmText = t.allDay ? (e.name + " today") : (e.name + " starts in 1 hour");
  lines.push("BEGIN:VALARM", alarmTrigger, "ACTION:DISPLAY", "DESCRIPTION:" + esc(alarmText),
    "END:VALARM", "END:VEVENT", "END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

// Compact stamps for the Google / Outlook deeplinks.
function googleUrl(e) {
  const t = resolveTimes(e); if (!t) return SITE;
  const dates = t.allDay
    ? dateOnly(t.y, t.mo, t.da) + "/" + dateOnly(t.endY, t.endMo, t.endDa)
    : localStamp(t.y, t.mo, t.da, t.sh, t.sm) + "/" + localStamp(t.endY, t.endMo, t.endDa, t.eh, t.em);
  const u = new URL("https://calendar.google.com/calendar/render");
  u.searchParams.set("action", "TEMPLATE");
  u.searchParams.set("text", e.name || "Event");
  u.searchParams.set("dates", dates);
  if (!t.allDay) u.searchParams.set("ctz", TZID);
  const loc = locationOf(e); if (loc) u.searchParams.set("location", loc);
  u.searchParams.set("details", descriptionOf(e));
  return u.toString();
}
function outlookUrl(e, host) {
  const t = resolveTimes(e); if (!t) return SITE;
  // Outlook deeplink wants ISO 8601. Use UTC so Outlook places it correctly.
  let startISO, endISO, allday = false;
  if (t.allDay) {
    allday = true;
    startISO = t.y + "-" + pad(t.mo) + "-" + pad(t.da);
    endISO = t.endY + "-" + pad(t.endMo) + "-" + pad(t.endDa);
  } else {
    // America/Edmonton is UTC-7 (MST) / UTC-6 (MDT); use a fixed -07:00 offset string.
    startISO = t.y + "-" + pad(t.mo) + "-" + pad(t.da) + "T" + pad(t.sh) + ":" + pad(t.sm) + ":00";
    endISO = t.endY + "-" + pad(t.endMo) + "-" + pad(t.endDa) + "T" + pad(t.eh) + ":" + pad(t.em) + ":00";
  }
  const base = (host && /office\.com/.test(host)) ? "https://outlook.office.com" : "https://outlook.live.com";
  const u = new URL(base + "/calendar/0/deeplink/compose");
  u.searchParams.set("path", "/calendar/action/compose");
  u.searchParams.set("rru", "addevent");
  u.searchParams.set("subject", e.name || "Event");
  u.searchParams.set("startdt", startISO);
  u.searchParams.set("enddt", endISO);
  if (allday) u.searchParams.set("allday", "true");
  const loc = locationOf(e); if (loc) u.searchParams.set("location", loc);
  u.searchParams.set("body", descriptionOf(e));
  return u.toString();
}

// Best-effort interaction logging (anon key; same table the site writes to).
async function logInteraction(type, value) {
  try {
    await fetch(`${SUPABASE_BASE}/interactions`, {
      method: "POST",
      headers: { apikey: ANON_KEY, Authorization: "Bearer " + ANON_KEY, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ interaction_type: type, value: String(value).slice(0, 180) })
    });
  } catch (_) { /* never block the redirect on a logging failure */ }
}

module.exports = {
  SITE, TZID, SUPABASE_BASE, ANON_KEY, esc, fetchEvent, fetchBusiness, resolveTimes,
  buildIcs, googleUrl, outlookUrl, locationOf, pageUrlOf, descriptionOf, logInteraction
};
