/*
 * Our Airdrie - edge-rendered business pages (Phase 4, step 2).
 * One serverless function renders every per-business page on demand and caches
 * it at the Vercel edge, so 3,900+ businesses are crawlable without committing
 * 3,900 files. Two entry points (wired in vercel.json):
 *   /directory/<category>/<slug>  -> render the business page (301 to canonical
 *                                    if the category or slug in the URL drifts)
 *   /b/<id>                        -> stable shortlink; 301 to the canonical page
 * slug = kebab(name)-<id>; the trailing id is what the lookup uses, so a renamed
 * business never 404s. Data-gated: a business with a street address is indexable
 * (in the sitemap, index,follow); the rest render noindex,follow - reachable and
 * shareable, kept out of Google's index to avoid thin-content signals.
 */
const { SITE, ANON_KEY, fetchBusiness, logInteraction, displayName, CHROME_CSS, CHROME_JS, chromeHeader, chromeTabbar, chromeFooter } = require("./cal/_shared");

const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const attr = s => esc(s).replace(/'/g, "&#39;");
const trim = (s, n) => { s = String(s == null ? "" : s).replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1).replace(/\s\S*$/, "") + "…" : s; };
function slugify(s) { return String(s || "item").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/g, "") || "item"; }
const catSlugOf = c => slugify(c || "other-uncategorized");
const bizSlugOf = b => slugify(b.name) + "-" + b.id;
const normUrl = u => { u = String(u || "").trim(); if (!u) return ""; return /^https?:\/\//i.test(u) ? u : "https://" + u; };
// item 11: only return a usable URL for a plausible website. Rejects junk data
// (http://NA, "Under Construction", bare emails, URLs with spaces, no-dot hosts)
// so the Website button is hidden rather than linking nowhere. Source unchanged.
const validSite = raw => {
  let u = String(raw || "").trim();
  if (!u || /\s/.test(u)) return "";
  if (/@/.test(u) && !/^https?:\/\//i.test(u)) return "";
  if (/^(na|n\/a|n\.a\.?|none|nil|tbd|tba|undefined|null|pending|unknown|under[-\s]?construction|coming[-\s]?soon)$/i.test(u)) return "";
  if (!/^https?:\/\//i.test(u)) u = "https://" + u;
  let pu;
  try { pu = new URL(u); } catch (e) { return ""; }
  if (pu.username || pu.password) return "";   // reject e.g. http://name@gmail.com (a bare email given a scheme)
  const host = pu.hostname;
  if (!host || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) return "";
  return u;
};
const telHref = p => { const d = String(p || "").replace(/[^0-9]/g, ""); if (!d) return ""; return "tel:+" + (d.length === 10 ? "1" + d : d); };

const C = { navy: "#173445", blue: "#1E5677", orange: "#E07A4F", deepO: "#D2683C", cream: "#FBF7F0", page: "#EAE3D6", ink: "#22302E", body: "#46544F", mute: "#5C665F", border: "#EAE2D3", gold: "#E7A15E", green: "#3F8E6E" };
const GA = `<script async src="https://www.googletagmanager.com/gtag/js?id=G-E8N04KE72N"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-E8N04KE72N');</script>`;
const TRACK = `<script>/* oa-track-page (anon key, public-safe) */(function(){if(location.protocol==="file:")return;var K="${ANON_KEY}",U="https://qehxqhgpypublcqxocgt.supabase.co/rest/v1/interactions";function sid(){try{var s=localStorage.getItem("oa_sid");if(!s){s=Date.now().toString(36)+Math.random().toString(36).slice(2,10);localStorage.setItem("oa_sid",s);}return s;}catch(e){return"anon";}}function log(t,v){try{fetch(U,{method:"POST",keepalive:true,headers:{apikey:K,Authorization:"Bearer "+K,"Content-Type":"application/json","Prefer":"return=minimal"},body:JSON.stringify({interaction_type:t,value:v,session_id:sid()})}).catch(function(){});}catch(e){}}try{log("page_view",location.pathname);}catch(e){}})();</script>`;
const SUB_URL = "https://qehxqhgpypublcqxocgt.supabase.co/rest/v1/form_submissions";
const SIGNUP = `<div class="signup"><h3>What&#39;s on in Airdrie, every Monday &amp; Friday</h3><p>Monday: your week ahead. Friday: your weekend plans. Free, unsubscribe anytime.</p><div id="oa-sub-form" style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;max-width:430px;margin:16px auto 0;"><input id="oa-sub-email" type="email" placeholder="you@email.com" style="flex:1;min-width:190px;padding:12px 14px;border:none;border-radius:10px;font-size:15px;color:#22302E;"><button id="oa-sub-btn" onclick="oaSubscribe()" style="border:none;background:var(--orangeT);color:#fff;font-weight:700;font-size:15px;padding:12px 22px;border-radius:10px;cursor:pointer;">Sign me up</button></div></div>`;
const SUBJS = `<script>function oaSubscribe(){var K="${ANON_KEY}";var el=document.getElementById("oa-sub-email"),email=(el&&el.value||"").trim();if(!email||email.indexOf("@")<1||email.indexOf(".",email.indexOf("@"))<0){alert("Please enter a valid email address.");return;}var btn=document.getElementById("oa-sub-btn");btn.textContent="Subscribing…";btn.disabled=true;fetch("${SUB_URL}",{method:"POST",headers:{apikey:K,Authorization:"Bearer "+K,"Content-Type":"application/json","Prefer":"return=minimal"},body:JSON.stringify({form_type:"newsletter",payload:{email:email,source:"directory"}})}).then(function(r){if(!r.ok)throw new Error("http");try{fetch("/api/welcome-email",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:email,type:"resident"})}).catch(function(){});}catch(e){}try{localStorage.setItem("oa_subscribed","1")}catch(e){}document.getElementById("oa-sub-form").innerHTML='<p style="margin:0;font-weight:700;color:#fff;">✓ Thanks! You are subscribed. Check your inbox to confirm.</p>';}).catch(function(){btn.textContent="Subscribe";btn.disabled=false;alert("Sorry, something went wrong. Please try again.");});}</script>`;
const FOOT = `<div class="note" style="color:var(--mute);font-size:13px;text-align:center;margin-top:30px"><p>Listing details are drawn from public business records and may change — always worth a quick call ahead.</p></div>`;

const STYLE = `<style>
  :root{--navy:${C.navy};--orange:${C.orange};--deepO:${C.deepO};--cream:${C.cream};--page:${C.page};--ink:${C.ink};--body:${C.body};--mute:${C.mute};--border:${C.border};--blue:${C.blue};--gold:${C.gold};--green:${C.green};--orangeT:#BE5530}
  *{box-sizing:border-box;margin:0;padding:0}
  body{background:var(--page);color:var(--body);font-family:'Hanken Grotesk',-apple-system,Segoe UI,Arial,sans-serif;line-height:1.6}
  a{color:var(--blue)}
  a:focus-visible,button:focus-visible,input:focus-visible,select:focus-visible,[tabindex]:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
  .wrap{max-width:1040px;margin:0 auto;padding:0 18px 60px}
  header.top{background:var(--navy);color:#fff}
  .topin{max-width:1040px;margin:0 auto;padding:16px 18px;display:flex;align-items:center;gap:12px}
  .topin img{height:30px;width:auto;display:block}
  .topin a{margin-left:auto;color:#CBDBE3;text-decoration:none;font-size:14px;font-weight:600}
  h1{font-family:'Bricolage Grotesque',Georgia,serif;font-weight:700;line-height:1.1}
  .crumb{font-size:13px;color:var(--mute);margin:16px 0 0}
  .crumb a{color:var(--blue);text-decoration:underline}
  .biz-hero{background:#0e2b38;border-radius:18px;margin-top:14px;padding:28px 26px;color:#fff}
  .biz-hero .tag{display:inline-block;background:var(--orangeT);color:#fff;font-size:11px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;padding:4px 10px;border-radius:999px}
  .biz-hero h1{font-size:32px;margin:12px 0 6px;color:#fff}
  .biz-hero .sub{color:#E5EEF4;font-weight:600;font-size:16px}
  .acts{display:flex;gap:10px;flex-wrap:wrap;margin:20px 0 6px}
  .btn{display:inline-flex;align-items:center;gap:7px;border:none;border-radius:10px;font:700 14px 'Hanken Grotesk',Arial;cursor:pointer;text-decoration:none;padding:11px 16px}
  .btn.p{background:var(--orangeT);color:#fff}.btn.s{background:#fff;color:var(--navy);border:1px solid var(--border)}
  .body{background:#fff;border:1px solid var(--border);border-radius:14px;padding:22px 24px;margin-top:16px}
  .body h2{font-family:'Bricolage Grotesque',Georgia,serif;color:var(--navy);font-size:18px;margin:0 0 8px}
  .body p{margin:0 0 12px;font-size:16px;color:#3f4b47}
  .facts{list-style:none;margin:6px 0 0;padding:0}
  .facts li{padding:8px 0;border-bottom:1px solid var(--border);font-size:15px}
  .facts li:last-child{border-bottom:none}
  .facts li b{color:var(--navy);display:inline-block;min-width:92px;vertical-align:top}
  .facts li a{word-break:break-word}
  .back{display:inline-block;margin-top:16px;font-weight:700;color:var(--blue);text-decoration:none}
  .signup{background:var(--navy);color:#fff;border-radius:16px;padding:26px;text-align:center;margin-top:34px}
  .signup h3{font-family:'Bricolage Grotesque',Georgia,serif;font-size:22px}.signup p{color:#AEC6D2;margin:8px 0 14px}
  footer{color:var(--mute);font-size:13px;text-align:center;margin-top:34px}footer a{color:var(--blue)}
  @media(max-width:600px){.biz-hero h1{font-size:25px}}
${CHROME_CSS}
</style>`;

function page(b) {
  const catSlug = catSlugOf(b.category);
  const bizSlug = bizSlugOf(b);
  const url = `${SITE}/directory/${catSlug}/${bizSlug}`;
  const cat = b.category || "Business";
  const dn = displayName(b.name);
  const addr = (b.address || "").trim();
  const site = validSite(b.website);
  const tel = telHref(b.phone);
  const noindex = !addr; // data gate: index only businesses with a street address
  const title = `${dn} — ${cat} in Airdrie, AB | Our Airdrie`;
  const desc = trim(`${dn} — ${cat} in Airdrie, Alberta.` + (addr ? ` ${addr}.` : "") + (b.phone ? ` Phone ${b.phone}.` : "") + ` Find local businesses on Our Airdrie.`, 155);
  const dest = encodeURIComponent([b.name, addr || "Airdrie AB"].filter(Boolean).join(", "));

  // LocalBusiness JSON-LD, only the fields we actually have.
  const ld = { "@context": "https://schema.org", "@type": "LocalBusiness", "name": dn, "url": url };
  if (addr) {
    const pa = { "@type": "PostalAddress", "streetAddress": addr, "addressCountry": "CA" };
    if (/airdrie/i.test(addr)) pa.addressLocality = "Airdrie";
    if (/\bAB\b|alberta/i.test(addr)) pa.addressRegion = "AB";
    ld.address = pa;
  }
  if (b.phone) ld.telephone = b.phone;
  if (site) ld.sameAs = [site];

  const facts = [
    ["Category", `<a href="${SITE}/directory/${catSlug}">${esc(cat)}</a>`],
    addr ? ["Address", esc(addr)] : null,
    b.phone ? ["Phone", tel ? `<a href="${attr(tel)}">${esc(b.phone)}</a>` : esc(b.phone)] : null,
    site ? ["Website", `<a href="${attr(site)}" target="_blank" rel="noopener nofollow">${esc(site.replace(/^https?:\/\//, "").replace(/\/$/, ""))}</a>`] : null
  ].filter(Boolean).map(r => `<li><b>${r[0]}</b> ${r[1]}</li>`).join("");

  const head = `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title translate="no">${esc(title)}</title>
<meta name="description" content="${attr(desc)}">
<link rel="canonical" href="${url}">
<meta name="robots" content="${noindex ? "noindex,follow" : "index,follow"}">
<meta property="og:type" content="website">
<meta property="og:title" content="${attr(dn + " · " + cat + " · Airdrie")}">
<meta property="og:description" content="${attr(desc)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${SITE}/assets/brand/social/share-image-1200x630.png?v=2"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta property="og:site_name" content="Our Airdrie">
<meta name="twitter:card" content="summary">
<link rel="icon" href="/assets/brand/favicon.svg" type="image/svg+xml"><link rel="icon" href="/assets/brand/favicon.ico" sizes="48x48"><link rel="apple-touch-icon" href="/assets/brand/apple-touch-icon.png"><meta name="theme-color" content="#163c4f">
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600..700&family=Hanken+Grotesk:wght@400;600;700&display=swap" rel="stylesheet">
${STYLE}
<script type="application/ld+json">${JSON.stringify(ld)}</script>
${GA}</head><body>
${chromeHeader("directory")}`;

  const body = `
<main class="wrap">
  <div class="crumb"><a href="${SITE}/directory">Directory</a> › <a href="${SITE}/directory/${catSlug}">${esc(cat)}</a> › ${esc(trim(dn, 60))}</div>
  <div class="biz-hero"><span class="tag">${esc(cat)}</span><h1 class="notranslate" translate="no">${esc(dn)}</h1><div class="sub">${addr ? esc(addr) : "Airdrie, Alberta"}</div></div>
  <div class="acts">
    ${tel ? `<a class="btn p" href="${attr(tel)}"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px;margin-right:6px"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.3 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2Z"/></svg>Call</a>` : ""}
    <a class="btn ${tel ? "s" : "p"}" href="https://www.google.com/maps/dir/?api=1&destination=${dest}" target="_blank" rel="noopener"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px;margin-right:6px"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>Directions</a>
    ${site ? `<a class="btn s" href="${attr(site)}" target="_blank" rel="noopener nofollow"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px;margin-right:6px"><circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 4 10 15 15 0 0 1-4 10 15 15 0 0 1-4-10 15 15 0 0 1 4-10Z"/></svg>Website</a>` : ""}
    <button class="btn s" onclick="oaShare()"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px;margin-right:6px"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5 8.6 10.5"/></svg>Share</button>
  </div>
  <div class="body">
    <p>${esc(dn)} is listed under ${esc(cat)} in the Our Airdrie community business directory${addr ? "." : " for Airdrie, Alberta."}</p>
    <h2>Details</h2>
    <ul class="facts">${facts}</ul>
    <a class="back" href="${SITE}/directory/${catSlug}">&larr; More ${esc(cat.toLowerCase())} in Airdrie</a>
  </div>
  ${SIGNUP}
  ${FOOT}
</main>
${chromeFooter()}${chromeTabbar("directory")}
<script>function oaShare(){var d={title:${JSON.stringify(dn)},text:${JSON.stringify(trim(dn + " · Airdrie", 90))},url:location.href};if(navigator.share){navigator.share(d).catch(function(){});}else{navigator.clipboard&&navigator.clipboard.writeText(location.href);var bt=event.currentTarget;var t=bt.textContent;bt.textContent="✓ Link copied";setTimeout(function(){bt.textContent=t;},1800);}}</script>
${CHROME_JS}${TRACK}${SUBJS}
</body></html>`;
  return { html: head + body, url, catSlug, bizSlug, noindex };
}

function redirect(res, loc, permanent) {
  res.statusCode = permanent ? 301 : 302;
  res.setHeader("Location", loc);
  res.setHeader("Cache-Control", permanent ? "public, max-age=3600, s-maxage=86400" : "public, max-age=60");
  res.end();
}

module.exports = async (req, res) => {
  const q = req.query || {};
  const idParam = String(q.id || "").trim();              // /b/:id shortlink
  const slug = String(q.slug || "").trim();               // /directory/:category/:slug
  const id = /^\d+$/.test(idParam) ? idParam : (slug.match(/-(\d+)$/) || [])[1];

  if (!id) return redirect(res, "/directory", false);

  let b = null;
  try { b = await fetchBusiness(id); } catch (_) {}
  if (!b || b.name == null) return redirect(res, "/directory", false);

  const rendered = page(b);

  // /b/<id>, or a drifted category/slug -> 301 to the canonical page.
  if (idParam || q.category !== rendered.catSlug || slug !== rendered.bizSlug) {
    return redirect(res, "/directory/" + rendered.catSlug + "/" + rendered.bizSlug, true);
  }

  try { logInteraction("biz_page", id); } catch (_) {}
  res.statusCode = 200;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=600, s-maxage=86400, stale-while-revalidate=604800");
  res.end(rendered.html);
};
