const nodemailer = require("nodemailer");

const TEMPLATES = {
  resident: {
    subject: "Welcome to Our Airdrie!",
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
      await transporter.sendMail({
        from: '"Our Airdrie" <contact@ourairdrie.ca>',
        to: email,
        subject: TEMPLATES[type].subject,
        html: buildHtml(type)
      });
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
