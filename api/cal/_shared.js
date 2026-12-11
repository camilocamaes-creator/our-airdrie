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

/* ---- Shared site chrome for the edge-rendered detail pages (biz.js, e.js) ----
 * Keeps /directory/<cat>/<slug> and /events/<slug> matching the static pages and
 * the app: same header + nav + CTA, phone bottom tab bar, footer. displayName is
 * the app's _tc title-casing (only fixes mostly-uppercase names; keeps acronyms).
 */
function displayName(s) {
  s = String(s == null ? "" : s);
  if (!s) return "";
  var L = s.replace(/[^A-Za-z]/g, "").length, U = s.replace(/[^A-Z]/g, "").length;
  if (L && U / L < 0.7) return s;
  var ACR = { ab: "AB", bc: "BC", sk: "SK", hvac: "HVAC", bbq: "BBQ", llp: "LLP", llc: "LLC", ltd: "Ltd.", inc: "Inc.", co: "Co.", corp: "Corp.", lp: "LP", pc: "PC", dj: "DJ", atv: "ATV", rv: "RV", tv: "TV", ac: "AC", it: "IT", led: "LED", pvc: "PVC", usa: "USA", ii: "II", iii: "III", iv: "IV" };
  return s.toLowerCase().replace(/[a-z0-9'.&-]+/g, function (w) {
    var b = w.replace(/[^a-z0-9]/g, "");
    if (ACR[b]) return ACR[b];
    if (/^[0-9]/.test(w)) return w;
    return w.charAt(0).toUpperCase() + w.slice(1);
  });
}
const CHROME_CSS = `
  header.oa-top{background:var(--navy);color:#fff;position:relative;z-index:30}
  .oa-topin{max-width:1040px;margin:0 auto;padding:12px 18px;display:flex;align-items:center;gap:14px}
  .oa-topin .oa-logo{height:30px;width:auto;display:block;flex:0 0 auto}
  .oa-nav{margin-left:auto;display:flex;align-items:center;gap:4px}
  .oa-nav a{color:#CBDBE3;text-decoration:none;font-size:14px;font-weight:600;padding:7px 10px;border-radius:999px;white-space:nowrap}
  .oa-nav a:hover{color:#fff}
  .oa-nav a.on{color:#fff;font-weight:700;background:rgba(255,255,255,.12)}
  .oa-cta{margin-left:6px;display:inline-flex;align-items:center;gap:6px;background:#c2542c;color:#fff !important;font-weight:700;padding:8px 14px;border-radius:999px;white-space:nowrap}
  .oa-burger{margin-left:auto;display:none;background:none;border:0;color:#fff;padding:8px;border-radius:8px;cursor:pointer}
  .oa-menu{display:none;background:#102A3A;border-top:1px solid rgba(255,255,255,.08)}
  .oa-menu a{display:block;color:#E5EEF4;text-decoration:none;font-weight:600;padding:12px 18px;border-bottom:1px solid rgba(255,255,255,.06)}
  .oa-menu a.on{color:#fff;background:rgba(255,255,255,.06)}
  .oa-menu.open{display:block}
  @media(max-width:1200px){.oa-nav{display:none}.oa-burger{display:inline-flex}}
  .oa-tabbar{display:none;position:fixed;left:0;right:0;bottom:0;z-index:60;background:#fff;border-top:1px solid #ECE3D6;padding:6px 4px calc(6px + env(safe-area-inset-bottom,0px));justify-content:space-around}
  .oa-tabbar a{flex:1;display:flex;flex-direction:column;align-items:center;gap:2px;color:#5C665F;text-decoration:none;font-size:11px;font-weight:600;padding:4px 2px;border-radius:10px}
  .oa-tabbar a[aria-current="page"]{color:#C2542C}
  @media(max-width:760px){.oa-tabbar{display:flex}body{padding-bottom:70px}}
  footer.oa-foot{background:var(--navy);color:#CBDBE3;margin-top:40px}
  .oa-footin{max-width:1040px;margin:0 auto;padding:30px 18px;display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:20px}
  .oa-foot h4{color:#fff;font-size:13px;letter-spacing:.06em;text-transform:uppercase;margin:0 0 10px}
  .oa-foot a{display:block;color:#CBDBE3;text-decoration:none;font-size:14px;padding:3px 0}
  .oa-foot a:hover{color:#fff;text-decoration:underline}
  .oa-footbar{border-top:1px solid rgba(255,255,255,.1);text-align:center;font-size:13px;color:#9FB4C0;padding:16px}
  @media(max-width:1200px){#oa-lang{display:none !important}}
  .oa-menu-lang{padding:12px 18px 14px;border-top:1px solid rgba(255,255,255,.08)}
  .oa-menu-lh{display:block;color:#9FB4C0;font-size:11px;letter-spacing:.08em;text-transform:uppercase;margin-bottom:9px}
  .oa-menu-lang button{display:inline-block;background:rgba(255,255,255,.06);color:#E5EEF4;border:1px solid rgba(255,255,255,.14);border-radius:999px;padding:8px 13px;margin:0 7px 7px 0;font-size:14px;font-weight:600;cursor:pointer;min-height:40px}
  .oa-menu-lang button:hover{background:rgba(255,255,255,.12);color:#fff}
`;
const _LANG_MENU = `<div class="oa-menu-lang notranslate" translate="no" role="group" aria-label="Language"><span class="oa-menu-lh">Language</span>`
  + [["en","English"],["es","Español"],["fr","Français"],["zh-CN","中文"],["hi","हिन्दी"],["pa","ਪੰਜਾਬੀ"]]
    .map(([c, l]) => `<button type="button" onclick="oaSetLang('${c}')">${l}</button>`).join("") + `</div>`;
const _NAV = [["home", "Home", "/"], ["events", "Events", "/events"], ["directory", "Directory", "/directory"], ["resources", "Resources", "/?page=resources"], ["garbage", "Garbage", "/?page=garbage"], ["transit", "Transit", "/?page=transit"], ["about", "About", "/?page=about"], ["volunteer", "Volunteer", "/volunteer"]];
function chromeHeader(active) {
  const nav = _NAV.map(([k, l, h]) => `<a href="${h}"${k === active ? ' class="on" aria-current="page"' : ""}>${l}</a>`).join("");
  const menu = _NAV.map(([k, l, h]) => `<a href="${h}"${k === active ? ' class="on" aria-current="page"' : ""}>${l}</a>`).join("") + `<a href="/?page=contact">List your business free</a>`;
  return `<header class="oa-top"><div class="oa-topin">
  <a href="/"><img class="oa-logo" src="/assets/brand/logo/our-airdrie-wordmark-reversed.svg" alt="Our Airdrie"></a>
  <nav class="oa-nav" aria-label="Primary">${nav}<a class="oa-cta" href="/?page=contact">List your business free</a></nav>
  <button class="oa-burger" aria-label="Menu" aria-expanded="false" aria-controls="oaMenu" onclick="oaMenu(this)"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path class="oa-bi" d="M4 7h16M4 12h16M4 17h16"/></svg></button>
</div><div class="oa-menu" id="oaMenu">${menu}${_LANG_MENU}</div></header>`;
}
const _ICON = {
  today: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9.5 12 3l9 6.5"/><path d="M5 10v10h14V10"/></svg>',
  events: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4"/></svg>',
  directory: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>',
  pickup: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 19H4.8a1.8 1.8 0 0 1-1.6-.9 1.8 1.8 0 0 1 0-1.8L7.2 9.5"/><path d="M11 19h8.2a1.8 1.8 0 0 0 1.6-.9 1.8 1.8 0 0 0 0-1.8l-1.2-2.1"/><path d="m14 16-3 3 3 3"/><path d="M8.3 13.6 7.2 9.5 3.1 10.6"/><path d="m9.3 5.8 1.1-1.9A1.8 1.8 0 0 1 12 3a1.8 1.8 0 0 1 1.5.9l3.9 6.8"/><path d="m13.4 9.6 4.1 1.1 1.1-4.1"/></svg>',
  more: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>'
};
function chromeTabbar(active) {
  const T = [["today", "Today", "/"], ["events", "Events", "/events"], ["directory", "Directory", "/directory"], ["pickup", "Pickup", "/?page=garbage"], ["more", "More", "/?page=about"]];
  return `<nav class="oa-tabbar" aria-label="Primary">` + T.map(([k, l, h]) => `<a href="${h}"${k === active ? ' aria-current="page"' : ""}>${_ICON[k] || ""}<span>${l}</span></a>`).join("") + `</nav>`;
}
function chromeFooter() {
  return `<footer class="oa-foot"><div class="oa-footin">
  <div><h4>Explore</h4><a href="/events">Events</a><a href="/directory">Directory</a><a href="/?page=resources">Resources</a><a href="/volunteer">Volunteer Airdrie</a></div>
  <div><h4>Living in Airdrie</h4><a href="/?page=garbage">Garbage &amp; recycling</a><a href="/?page=transit">Transit</a><a href="/?page=about">About &amp; FAQ</a></div>
  <div><h4 class="notranslate" translate="no">Our Airdrie</h4><a href="/?page=contact">List your business free</a><a href="/?page=contact">Contact</a><a href="/privacy.html">Privacy</a></div>
</div><div class="oa-footbar">A free community directory for Airdrie, Alberta · Updated daily · <a href="/" style="color:#CBDBE3">ourairdrie.ca</a></div></footer>`;
}
const CHROME_JS = `<script>function oaMenu(b){var m=document.getElementById("oaMenu");if(!m)return;var open=m.classList.toggle("open");b.setAttribute("aria-expanded",open?"true":"false");var p=b.querySelector(".oa-bi");if(p)p.setAttribute("d",open?"M6 6l12 12M18 6 6 18":"M4 7h16M4 12h16M4 17h16");}
function oaSetLang(c){var h=location.hostname,exp="googtrans=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/",root=(h.indexOf(".")>0&&!/^\\d{1,3}(\\.\\d{1,3}){3}$/.test(h))?h.split(".").slice(-2).join("."):null;document.cookie=exp;if(root)document.cookie=exp+";domain=."+root;if(c&&c!=="en"){document.cookie="googtrans=/en/"+c+";path=/";if(root)document.cookie="googtrans=/en/"+c+";path=/;domain=."+root;}location.reload();}</script>
<script>/*oa-weekend-guide-v2*/(function(){
  if(window.__oaWG)return; window.__oaWG=1;
  var DAY=2592000000;
  var SB="https://qehxqhgpypublcqxocgt.supabase.co/rest/v1/";
  var KEY="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFlaHhxaGdweXB1YmxjcXhvY2d0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODIzMDM4MDUsImV4cCI6MjA5Nzg3OTgwNX0.sj8mCISeMRHqSP-6nOgMtuzn8segvXiD4BccVDXB8jA";
  function lg(k){try{return localStorage.getItem(k);}catch(e){return null;}}
  function st(k,v){try{localStorage.setItem(k,v);}catch(e){}}
  function sid(){try{var s=localStorage.getItem("oa_sid");if(!s){s=Date.now().toString(36)+Math.random().toString(36).slice(2,10);localStorage.setItem("oa_sid",s);}return s;}catch(e){return "anon";}}
  function track(v){try{fetch(SB+"interactions",{method:"POST",keepalive:true,headers:{apikey:KEY,Authorization:"Bearer "+KEY,"Content-Type":"application/json",Prefer:"return=minimal"},body:JSON.stringify({interaction_type:"subscribe_box",value:v,session_id:sid()})}).catch(function(){});}catch(e){}}
  if(lg("oa_subscribed")==="1")return;
  var lastc=parseInt(lg("oa_sub_banner")||"0",10); if(lastc&&Date.now()-lastc<DAY)return;
  var io=null,node=null,shown=false,closed=false,fired=false,want=false,sectionOn=false,tid=null,armTries=0,armIv=null,observed=null,visIv=null;
  var CSS=".oa-wg{position:fixed;z-index:2147483000;box-sizing:border-box;right:24px;bottom:72px;width:380px;max-width:calc(100vw - 24px);opacity:0;transform:translateY(16px);transition:opacity .4s ease,transform .4s ease;}"
    +".oa-wg.oa-wg-in{opacity:1;transform:translateY(0);}"
    +".oa-wg-card{position:relative;background:#fff;border:1px solid #ece3d6;border-radius:20px;box-shadow:0 14px 34px -10px rgba(22,60,79,.45);padding:16px 16px 14px;font-family:'Hanken Grotesk',-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;color:#163c4f;}"
    +".oa-wg-x{position:absolute;top:8px;right:8px;width:44px;height:44px;display:flex;align-items:center;justify-content:center;border:0;background:transparent;color:#163c4f;cursor:pointer;border-radius:50%;padding:0;}"
    +".oa-wg-x:hover{background:#f4efe7;}.oa-wg-x svg{width:18px;height:18px;}"
    +".oa-wg-top{display:flex;gap:12px;align-items:flex-start;padding-right:30px;}"
    +".oa-wg-icon{flex:none;width:44px;height:44px;border-radius:12px;background:#163c4f;position:relative;overflow:hidden;}"
    +".oa-wg-icon:before{content:'';position:absolute;left:12px;top:9px;width:20px;height:20px;border-radius:50%;background:#f0b55c;}"
    +".oa-wg-icon:after{content:'';position:absolute;left:-4px;right:-4px;bottom:7px;height:9px;border-top:3px solid #fbf6f0;border-radius:50% 50% 0 0;}"
    +".oa-wg-eye{font:800 11px/1 'Hanken Grotesk',Arial,sans-serif;letter-spacing:.14em;color:#c8572f;margin:1px 0 3px;}"
    +".oa-wg-head{font-family:'Bricolage Grotesque','Hanken Grotesk',Georgia,serif;font-weight:700;font-size:18px;line-height:1.15;margin:0;color:#163c4f;}"
    +".oa-wg-sub{font-size:12.5px;color:#5b6b75;margin:4px 0 0;line-height:1.4;}"
    +".oa-wg form{display:flex;gap:8px;margin-top:12px;align-items:stretch;}"
    +".oa-wg-email{flex:1;min-width:0;height:44px;border:1.5px solid #d8cdbd;border-radius:12px;padding:0 12px;font:500 15px 'Hanken Grotesk',Arial,sans-serif;color:#163c4f;background:#fbf6f0;}"
    +".oa-wg-go{flex:none;height:44px;border:0;border-radius:12px;background:#c8572f;color:#fff;font:700 15px 'Hanken Grotesk',Arial,sans-serif;padding:0 16px;cursor:pointer;}"
    +".oa-wg-go:disabled{opacity:.7;cursor:default;}"
    +".oa-wg-hp{position:absolute !important;left:-9999px !important;width:1px;height:1px;opacity:0;}"
    +".oa-wg-sr{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden;}"
    +".oa-wg-fine{font-size:11px;color:#8a979f;margin:8px 0 0;}"
    +".oa-wg-msg{display:none;font-size:12px;color:#c8572f;margin:8px 0 0;}"
    +".oa-wg-ok{display:flex;gap:12px;align-items:center;padding-right:30px;}"
    +".oa-wg-tick{flex:none;width:44px;height:44px;border-radius:50%;background:#e9f1ee;color:#2e6b5a;display:flex;align-items:center;justify-content:center;}"
    +"@media(max-width:760px){.oa-wg{left:12px;right:12px;width:auto;bottom:76px;}}";
  var CARD='<div class="oa-wg-card">'
    +'<button class="oa-wg-x" type="button" aria-label="Close"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"></path></svg></button>'
    +'<div class="oa-wg-top"><div class="oa-wg-icon" aria-hidden="true"></div>'
    +'<div><p class="oa-wg-eye">IN YOUR INBOX</p>'
    +'<p class="oa-wg-head">What&#39;s on in Airdrie, every Monday &amp; Friday</p>'
    +'<p class="oa-wg-sub">Monday: your week ahead. Friday: your weekend plans. Free, unsubscribe anytime.</p></div></div>'
    +'<form novalidate>'
    +'<input type="text" class="oa-wg-hp" tabindex="-1" autocomplete="off" aria-hidden="true">'
    +'<label class="oa-wg-sr" for="oa-wg-email">Email address</label>'
    +'<input id="oa-wg-email" class="oa-wg-email notranslate" translate="no" type="email" inputmode="email" autocomplete="email" placeholder="you@email.com">'
    +'<button class="oa-wg-go" type="submit">Sign me up</button>'
    +'</form>'
    +'<p class="oa-wg-msg" role="alert"></p>'
    +'<p class="oa-wg-fine">Free. Unsubscribe anytime.</p>'
    +'</div>';
  var OKAY='<button class="oa-wg-x" type="button" aria-label="Close"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"></path></svg></button>'
    +'<div class="oa-wg-ok"><div class="oa-wg-tick" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"></path></svg></div>'
    +'<div><p class="oa-wg-head">You&#39;re in!</p><p class="oa-wg-sub">Check your inbox to confirm. See you soon.</p></div></div>';
  function addFont(){ if(document.getElementById("oa-wg-font"))return; try{var l=document.createElement("link");l.id="oa-wg-font";l.rel="stylesheet";l.href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600..700&family=Hanken+Grotesk:wght@400;600;700&display=swap";(document.head||document.documentElement).appendChild(l);}catch(e){} }
  function addCss(){ if(document.getElementById("oa-wg-css"))return; var s=document.createElement("style");s.id="oa-wg-css";s.appendChild(document.createTextNode(CSS));(document.head||document.documentElement).appendChild(s); }
  function secEl(){ return document.getElementById("oa-wg-signup"); }
  function formOpen(){ var a=document.activeElement; if(!a)return false; var t=(a.tagName||"").toLowerCase(); if(t==="input"||t==="textarea"||t==="select")return true; if(a.isContentEditable)return true; return false; }
  function build(){
    if(closed||node||document.getElementById("oa-wg-box"))return;
    addFont(); addCss();
    node=document.createElement("div"); node.id="oa-wg-box"; node.className="oa-wg"; node.setAttribute("role","complementary"); node.setAttribute("aria-label","Our Airdrie newsletter signup");
    node.innerHTML=CARD;
    (document.body||document.documentElement).appendChild(node);
    requestAnimationFrame(function(){ if(node)node.className="oa-wg oa-wg-in"; });
    var x=node.querySelector(".oa-wg-x"); if(x)x.onclick=function(){dismiss(true);};
    var f=node.querySelector("form"); var inp=node.querySelector("input[type=email]"); var hp=node.querySelector(".oa-wg-hp"); var msg=node.querySelector(".oa-wg-msg"); var btn=node.querySelector("button[type=submit]");
    if(f)f.addEventListener("submit",function(e){e.preventDefault(); doSub(inp,hp,msg,btn);});
    refreshVis();
    if(!visIv)visIv=setInterval(refreshVis,500);
    if(!shown){shown=true; track("shown");}
  }
  function removeNode(){ if(!node)return; var n=node; node.className="oa-wg"; node=null; setTimeout(function(){try{n&&n.parentNode&&n.parentNode.removeChild(n);}catch(e){}},420); }
  function dismiss(user){ if(user){st("oa_sub_banner",String(Date.now())); track("closed");} closed=true; cleanup(); removeNode(); }
  function doSub(inp,hp,msg,btn){
    if(hp&&hp.value){ okState(); return; }
    var email=(inp.value||"").trim();
    if(!email||email.indexOf("@")<1||email.indexOf(".",email.indexOf("@"))<0){ if(msg){msg.textContent="Please enter a valid email address.";msg.style.display="block";} try{inp.focus();}catch(e){} return; }
    if(node&&node.__busy)return; if(node)node.__busy=true; if(btn){btn.disabled=true;btn.textContent="Signing you up...";} if(msg)msg.style.display="none";
    fetch(SB+"form_submissions",{method:"POST",headers:{apikey:KEY,Authorization:"Bearer "+KEY,"Content-Type":"application/json",Prefer:"return=minimal"},body:JSON.stringify({form_type:"newsletter",payload:{email:email,source:"weekend-guide-box"}})})
      .then(function(r){ if(!r.ok)throw new Error("w"+r.status);
        try{fetch("/api/welcome-email",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:email,type:"resident"})}).catch(function(){});}catch(e){}
        st("oa_subscribed","1"); track("signup"); okState();
      })
      .catch(function(){ if(node)node.__busy=false; if(btn){btn.disabled=false;btn.textContent="Sign me up";} if(msg){msg.textContent="Sorry, that did not go through. Please try again.";msg.style.display="block";} });
  }
  function okState(){
    if(!node)return; var card=node.querySelector(".oa-wg-card"); if(card)card.innerHTML=OKAY;
    var x=node.querySelector(".oa-wg-x"); if(x)x.onclick=function(){dismiss(false);};
    setTimeout(function(){ closed=true; cleanup(); removeNode(); },6000);
  }
  function subscribed(){ return lg("oa_subscribed")==="1"; }
  function inView(el){ if(!el)return false; var r=el.getBoundingClientRect(); if(!r.width&&!r.height)return false; return r.top<window.innerHeight&&r.bottom>0; }
  function secEls(){ var out=[],i,els; var main=document.getElementById("oa-wg-signup"); if(main)out.push(main); els=document.getElementsByClassName("signup"); for(i=0;i<els.length;i++)out.push(els[i]); els=document.querySelectorAll('input[placeholder="you@email.com"]'); for(i=0;i<els.length;i++){ var e=els[i]; if(e.id==="oa-wg-email")continue; if(node&&node.contains(e))continue; out.push(e); } return out; }
  function secInView(){ var a=secEls(); for(var i=0;i<a.length;i++){ if(inView(a[i]))return true; } return false; }
  function refreshVis(){ if(subscribed()){ if(node){closed=true; cleanup(); removeNode();} return; } if(node)node.style.visibility=secInView()?"hidden":"visible"; }
  function pct(){ var se=document.documentElement; var sTop=window.pageYOffset||se.scrollTop||0; var h=(se.scrollHeight||document.body.scrollHeight||0)-window.innerHeight; return h>0?(sTop/h):0; }
  function render(){ if(fired||closed||!want)return; if(subscribed()){closed=true; cleanup(); return;} if(secInView())return; if(formOpen())return; fired=true; build(); }
  function arm(){ if(!window.IntersectionObserver)return; var s=secEl(); if(!s||s===observed)return; if(io){try{io.disconnect();}catch(e){}} observed=s; io=new IntersectionObserver(function(es){ sectionOn=es[0].isIntersecting; refreshVis(); if(!sectionOn)render(); },{threshold:0}); io.observe(s); }
  function pastFirst(){ return (window.pageYOffset||document.documentElement.scrollTop||0) > window.innerHeight*0.6; }
  function startTimer(){ if(tid||fired)return; tid=setTimeout(function(){ want=true; render(); },30000); }
  function onScroll(){ arm(); if(pastFirst())startTimer(); if(!fired){ if(pct()>=0.6){ want=true; render(); } } else { refreshVis(); } }
  function onBlur(){ setTimeout(render,60); }
  function cleanup(){ if(tid)clearTimeout(tid); if(armIv){clearInterval(armIv);armIv=null;} if(visIv){clearInterval(visIv);visIv=null;} if(io){try{io.disconnect();}catch(e){}io=null;} window.removeEventListener("scroll",onScroll); document.removeEventListener("focusout",onBlur); }
  /* 30s timer starts only after the visitor scrolls past the first screen (see onScroll/startTimer) */
  window.addEventListener("scroll",onScroll,{passive:true});
  document.addEventListener("focusout",onBlur);
  arm(); armIv=setInterval(function(){ armTries++; arm(); if(armTries>60){clearInterval(armIv);armIv=null;} },400);
})();</script>`;

module.exports = {
  SITE, TZID, SUPABASE_BASE, ANON_KEY, esc, fetchEvent, fetchBusiness, resolveTimes,
  buildIcs, googleUrl, outlookUrl, locationOf, pageUrlOf, descriptionOf, logInteraction,
  displayName, CHROME_CSS, CHROME_JS, chromeHeader, chromeTabbar, chromeFooter
};
