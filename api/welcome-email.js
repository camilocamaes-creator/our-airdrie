const nodemailer = require("nodemailer");
const crypto = require("crypto");

const SITE = "https://www.ourairdrie.ca";
const LOGO = SITE + "/assets/brand/logo/our-airdrie-wordmark-reversed.png";
const FROM_EMAIL = "contact@ourairdrie.ca";
const MAILING = "Our Airdrie, Airdrie, Alberta, Canada";

// mailto fallback (kept as the second List-Unsubscribe entry).
const UNSUB_MAILTO = "mailto:" + FROM_EMAIL + "?subject=Unsubscribe&body=" + encodeURIComponent("Please unsubscribe me from Our Airdrie emails.");

// One-tap unsubscribe token: AES-256-GCM(email), matches newsletter/unsub-token.js
// and api/unsubscribe.js. Secret in the Vercel env var UNSUB_TOKEN_SECRET.
const UNSUB_AAD = Buffer.from("oa-unsub-v1");
function b64url(buf) { return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
function unsubToken(email) {
  const secret = (process.env.UNSUB_TOKEN_SECRET || "").trim();
  const key = crypto.createHash("sha256").update(secret).digest();
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(UNSUB_AAD);
  const ct = Buffer.concat([c.update(String(email).toLowerCase().trim(), "utf8"), c.final()]);
  return b64url(Buffer.concat([iv, c.getAuthTag(), ct]));
}
function unsubUrlFor(email) { return SITE + "/unsubscribe?t=" + unsubToken(email); }

const TEMPLATES = {
  resident: {
    subject: "Welcome to Our Airdrie! Your first email arrives Monday or Friday",
    heading: "Welcome to Our Airdrie!",
    body: "You're in. Twice a week we send you what's happening in Airdrie: Monday is your week ahead, and Friday is the weekend guide with the best local events. Your first email arrives this Monday or Friday morning, whichever comes first.",
    footer: "No spam, ever. You can unsubscribe anytime just by replying to one of our emails."
  },
  business: {
    subject: "Your business listing on Our Airdrie",
    heading: "Welcome aboard!",
    body: "Thanks for adding your business to Our Airdrie. We'll review your details and follow up shortly to get it fully listed in the directory.",
    footer: "Questions in the meantime? Just reply to this email."
  },
  missing_business: {
    subject: "Got it - thanks for the tip!",
    heading: "Thanks for the tip!",
    body: "We've got your business suggestion for Our Airdrie. We'll review the details and add it to the directory soon.",
    footer: "We appreciate you helping fill in the gaps."
  },
  event_submission: {
    subject: "Thanks for the event tip!",
    heading: "Thanks for the tip!",
    body: "We'll review the event details you sent and add it to the Our Airdrie calendar soon.",
    footer: "We review every submission before it goes live."
  },
  suggestion: {
    subject: "Thanks for the suggestion!",
    heading: "Thanks for the suggestion!",
    body: "We read every suggestion and use them to decide what to build next on Our Airdrie.",
    footer: "No idea is too small."
  },
  reminder: {
    subject: "Garbage reminder set for Our Airdrie",
    heading: "You're on the reminder list!",
    body: "We'll send you a nudge the night before your neighbourhood's garbage and recycling pickup. No action needed — we'll reach out when collection day is coming up.",
    footer: "Reply to this email anytime to unsubscribe from reminders."
  }
};

// Simple branded card (business / tips / suggestions / reminder). Brand palette, Georgia wordmark.
function buildHtml(type) {
  const t = TEMPLATES[type];
  return `
  <div style="background:#FBF7F0; padding:32px 16px; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <div style="max-width:480px; margin:0 auto; background:#FFFFFF; border-radius:10px; overflow:hidden; border:1px solid #E5DFD3;">
      <div style="background:#173445; padding:28px 28px 22px;">
        <span style="font-family:Georgia,'Times New Roman',serif; color:#FFFFFF; font-size:22px; font-weight:700;">Our<span style="color:#e07a4f;">Airdrie</span></span>
      </div>
      <div style="padding:28px;">
        <h1 style="font-family:Georgia,'Times New Roman',serif; color:#173445; font-size:22px; margin:0 0 14px;">${t.heading}</h1>
        <p style="color:#2B2B2B; font-size:15.5px; line-height:1.6; margin:0 0 16px;">${t.body}</p>
        <p style="color:#6B6B6B; font-size:13.5px; line-height:1.6; margin:0;">${t.footer}</p>
      </div>
      <div style="background:#F3ECE0; padding:16px 28px; text-align:center;">
        <span style="color:#6B6B6B; font-size:12px;">Our Airdrie - an independent community project for Airdrie, AB</span>
      </div>
    </div>
  </div>`;
}

// Rich newsletter-styled welcome (resident signups). Table-based / Outlook-safe,
// same pieces/colours/fonts/footer as the Monday & Friday v6 newsletters.
const HEAD_FONT = "'Bricolage Grotesque','Helvetica Neue',Arial,sans-serif";
function miniCard(badge, title, copy) {
  return `<td class="stack" width="50%" valign="top" style="padding:0 6px 0 6px">
   <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;border:1px solid #ece3d6;border-radius:16px"><tr><td style="padding:16px 18px">
    <span style="display:inline-block;background:#163c4f;border-radius:7px;padding:3px 9px;font-size:11px;font-weight:800;letter-spacing:1px;color:#fff">${badge}</span>
    <h3 style="margin:10px 0 5px;font-family:${HEAD_FONT};font-weight:800;font-size:18px;line-height:1.15;color:#163c4f">${title}</h3>
    <p style="margin:0;font-size:13.5px;line-height:1.5;color:#5b6b75">${copy}</p>
   </td></tr></table></td>`;
}
function tile(href, title, sub) {
  return `<td class="stack" width="25%" style="padding:3px"><a href="${href}" style="display:block;background:#e9f1ee;border-radius:12px;padding:12px 12px;text-decoration:none;color:#163c4f;font-size:13px;font-weight:700;line-height:1.3">${title}<br><span style="font-weight:500;color:#5b6b75;font-size:12px">${sub}</span></a></td>`;
}
function buildResidentWelcome(email) {
  const unsubUrl = unsubUrlFor(email);
  const subject = TEMPLATES.resident.subject;
  const preheader = "Your first email arrives this Monday or Friday morning, whichever comes first. What's on in Airdrie, twice a week, free.";
  const html = `<!doctype html>
<html lang="en" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light only">
<title>Welcome to Our Airdrie</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600..800&display=swap" rel="stylesheet">
<style>@media (max-width:620px){.wrap{width:100%!important}.px{padding-left:18px!important;padding-right:18px!important}.stack{display:block!important;width:100%!important;box-sizing:border-box}}</style>
</head>
<body style="margin:0;padding:0;background:#e9e2d7">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${preheader}&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e9e2d7"><tr><td align="center" style="padding:22px 10px">
<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" style="width:600px;background:#fbf6f0;border-radius:18px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;color:#163c4f">

<tr><td style="background:#163c4f;padding:26px 32px 26px" class="px">
 <img src="${LOGO}" width="141" height="30" alt="Our Airdrie" style="display:block;border:0;height:30px;width:141px">
 <p style="margin:22px 0 0;font-size:12px;font-weight:800;letter-spacing:2px;color:#f0b55c">YOU'RE IN</p>
 <h1 style="margin:6px 0 8px;font-family:${HEAD_FONT};font-weight:800;font-size:34px;line-height:1.08;color:#fff;letter-spacing:-0.5px">Welcome to Our Airdrie.</h1>
 <p style="margin:0;font-size:16px;line-height:1.5;color:#cfe0ea">What's on in Airdrie, every Monday &amp; Friday. Free.</p>
</td></tr>

<tr><td style="padding:24px 32px 0" class="px">
 <p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#34505f">You're on the list. Twice a week we'll send you what's happening around town. Your first email arrives this Monday or Friday morning, whichever comes first.</p>
 <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
  ${miniCard("MON", "Your week ahead", "Everything on from Monday to Sunday, plus the week's weather, so you start the week knowing what's happening.")}
  ${miniCard("FRI", "The weekend guide", "The weekend's best events, hand-picked with photos, so you walk into Saturday already knowing what's on.")}
 </tr></table>
</td></tr>

<tr><td align="center" style="padding:22px 32px 4px" class="px">
 <a href="${SITE}/events" style="display:inline-block;background:#c8572f;color:#fff;text-decoration:none;border-radius:12px;padding:15px 26px;font-size:16px;font-weight:800">See what's on this week</a>
</td></tr>

<tr><td style="padding:22px 32px 0" class="px">
 <p style="margin:0 0 10px;font-size:12px;font-weight:800;letter-spacing:2px;color:#2e6b5a">EVERYDAY AIRDRIE</p>
 <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
  ${tile(SITE + "/?page=garbage", "Garbage &amp; recycling", "Pickup days &amp; reminders")}${tile(SITE + "/?page=transit", "Transit", "Routes &amp; ICE 901/902")}${tile(SITE + "/?page=resources", "Free resources", "211, support, volunteering")}${tile(SITE + "/events", "What's on", "Events this week")}
 </tr></table>
</td></tr>

<tr><td style="padding:20px 32px 0" class="px">
 <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef4f1;border:1px solid #d7e5df;border-radius:14px"><tr><td style="padding:18px 20px">
  <p style="margin:0 0 6px;font-family:${HEAD_FONT};font-weight:800;font-size:17px;line-height:1.2;color:#163c4f">Never miss garbage day</p>
  <p style="margin:0 0 14px;font-size:14px;line-height:1.5;color:#34505f">Add your pickup days to your phone's calendar and get a reminder the night before.</p>
  <a href="${SITE}/?page=garbage" style="display:inline-block;background:#163c4f;color:#fff;text-decoration:none;border-radius:10px;padding:11px 18px;font-size:14px;font-weight:800">Get garbage reminders</a>
 </td></tr></table>
</td></tr>

<tr><td style="padding:24px 32px 18px" class="px">
 <p style="margin:0;font-size:15px;line-height:1.5">See you around town,<br><b>Our Airdrie</b></p>
</td></tr>

<tr><td style="background:#163c4f;padding:22px 32px;text-align:center" class="px">
 <img src="${LOGO}" width="160" height="34" alt="Our Airdrie" style="display:inline-block;border:0;width:160px;height:34px">
 <p style="margin:12px 0 0;font-size:12px;line-height:1.6;color:#9fb6c3">You're getting this because you signed up for free Our Airdrie emails (every Monday &amp; Friday) at ourairdrie.ca. ${MAILING}.<br>
 <a href="${unsubUrl}" style="color:#f0b55c">Unsubscribe</a> &middot; one tap, no reply needed</p>
</td></tr>

</table></td></tr></table>
</body></html>`;

  const text = [
    "YOU'RE IN — Welcome to Our Airdrie!",
    "",
    "What's on in Airdrie, every Monday & Friday. Free.",
    "",
    "You're on the list. Twice a week we'll send you what's happening around town. Your first email arrives this Monday or Friday morning, whichever comes first.",
    "",
    "MON — Your week ahead: everything on from Monday to Sunday, plus the week's weather.",
    "FRI — The weekend guide: the weekend's best events, hand-picked with photos.",
    "",
    "See what's on this week:",
    "  " + SITE + "/events",
    "",
    "Everyday Airdrie:",
    "  Garbage & recycling: " + SITE + "/?page=garbage",
    "  Transit:             " + SITE + "/?page=transit",
    "  Free resources:      " + SITE + "/?page=resources",
    "  What's on:           " + SITE + "/events",
    "",
    "Never miss garbage day: add your pickup days to your phone's calendar and get a reminder the night before -> " + SITE + "/?page=garbage",
    "",
    "See you around town,",
    "Our Airdrie",
    "",
    "You're getting this because you signed up for free Our Airdrie emails (every Monday & Friday) at ourairdrie.ca. " + MAILING + ".",
    "Unsubscribe (one tap): " + unsubUrl
  ].join("\n");

  return { subject, html, text };
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  const { email, type, notify_only } = req.body || {};

  // notify_only: business/event/suggestion forms ping the owner without a submitter email to confirm
  if (!notify_only && (!email || !TEMPLATES[type])) {
    res.status(400).json({ error: "Missing or invalid email/type" });
    return;
  }

  try {
    const transporter = nodemailer.createTransport({
      host: "smtp.zohocloud.ca",
      port: 587,
      secure: false,
      auth: {
        user: "contact@ourairdrie.ca",
        pass: process.env.ZOHO_APP_PASSWORD
      }
    });

    // Submitter confirmation (skipped for notify_only pings, which have no real submitter email)
    if (!notify_only && email && TEMPLATES[type]) {
      if (type === "resident") {
        const w = buildResidentWelcome(email);
        await transporter.sendMail({
          from: '"Our Airdrie" <contact@ourairdrie.ca>',
          to: email,
          subject: w.subject,
          text: w.text,
          html: w.html,
          headers: {
            "List-Unsubscribe": "<" + unsubUrlFor(email) + ">, <" + UNSUB_MAILTO + ">",
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click"
          }
        });
      } else {
        await transporter.sendMail({
          from: '"Our Airdrie" <contact@ourairdrie.ca>',
          to: email,
          subject: TEMPLATES[type].subject,
          html: buildHtml(type)
        });
      }
    }

    // Notify the owner of every submission (never let this break the user's response)
    try {
      const OWNER = process.env.OWNER_EMAIL || "camilocamaes@gmail.com";
      const LABELS = {
        resident: "Newsletter signup",
        business: "Business listing request",
        missing_business: "Missing-business tip",
        event_submission: "Event submission",
        suggestion: "Suggestion",
        reminder: "Garbage reminder signup"
      };
      const label = LABELS[type] || type || "Form submission";
      const who = email || "(no email given)";
      // Include any extra fields the form sent (business name, event, idea, etc.), minus the ones we already show
      const extras = Object.entries(req.body || {})
        .filter(([k]) => !["email", "type", "notify_only"].includes(k))
        .map(([k, v]) => `<tr><td style="padding:2px 12px 2px 0;color:#6B6B6B;">${k}</td><td style="padding:2px 0;color:#1B3A4B;">${String(v)}</td></tr>`)
        .join("");
      await transporter.sendMail({
        from: '"Our Airdrie" <contact@ourairdrie.ca>',
        to: OWNER,
        replyTo: email || "contact@ourairdrie.ca",
        subject: `🔔 ${label}: ${who}`,
        html: `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:15px;color:#1B3A4B;">
          <p style="margin:0 0 12px;"><strong>New ${label.toLowerCase()}</strong> on Our Airdrie:</p>
          <table style="border-collapse:collapse;font-size:14px;">
            <tr><td style="padding:2px 12px 2px 0;color:#6B6B6B;">type</td><td style="padding:2px 0;color:#1B3A4B;">${type || "-"}</td></tr>
            <tr><td style="padding:2px 12px 2px 0;color:#6B6B6B;">email</td><td style="padding:2px 0;color:#1B3A4B;">${who}</td></tr>
            ${extras}
          </table>
          <p style="margin:14px 0 0;color:#6B6B6B;font-size:13px;">Submitted through a form on ourairdrie.ca.${email ? " Reply to this email to respond to them directly." : ""}</p>
        </div>`
      });
    } catch (notifyErr) {
      // Owner notification is best-effort; the signup itself already succeeded.
    }

    res.status(200).json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "Send failed", message: err.message });
  }
};
