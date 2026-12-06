import type { Email } from "./send.ts";


// ==========================================
// WHAT THE EMAILS SAY
// ==========================================
//
// Project names and people's names are typed by
// users, so they are escaped before they go
// anywhere near HTML. An invite that lets someone
// put a link or a fake button in another person's
// inbox, under our name, is a phishing kit.
//
// Plain layout, one button, and a text version for
// mail clients that show no HTML. Nothing here
// makes a promise about the product.
//

export function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}


// A name is typed by a user and lands in a
// stranger's inbox under our name, so links are
// taken out of it - mail clients turn bare
// addresses into links even in plain text. Length
// is capped for the subject line.

const LINKS = [
  /[a-z][a-z0-9+.-]*:\/\/\S+/gi,
  /\bwww\.\S+/gi,
  /\b[a-z0-9-]+(\.[a-z0-9-]+)*\.(com|in|net|org|io|co|app|dev|xyz|info|biz|me|ly|link|click|top|site|online|shop)\b\S*/gi,
];

export function tidy(value: string, max = 80) {
  let trimmed = value;

  for (const pattern of LINKS) {
    trimmed = trimmed.replace(pattern, "[link]");
  }

  trimmed = trimmed.replace(/\s+/g, " ").trim();

  return shorten(trimmed, max);
}


function shorten(value: string, max: number) {
  return value.length > max
    ? `${value.slice(0, max - 1)}…`
    : value;
}


function layout(options: {
  heading: string;
  body: string;
  button: { label: string; url: string };
  footer: string;
}) {
  return `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f6f5f2;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1a1a18">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #e6e3dd;border-radius:12px">
            <tr>
              <td style="padding:28px 28px 8px;font-size:15px;font-weight:600">Teamski</td>
            </tr>
            <tr>
              <td style="padding:8px 28px 0;font-size:20px;line-height:1.35;font-weight:600">${options.heading}</td>
            </tr>
            <tr>
              <td style="padding:12px 28px 0;font-size:14px;line-height:1.6;color:#4a4845">${options.body}</td>
            </tr>
            <tr>
              <td style="padding:24px 28px 28px">
                <a href="${options.button.url}" style="display:inline-block;background:#1a1a18;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:11px 18px;border-radius:8px">${options.button.label}</a>
              </td>
            </tr>
          </table>
          <p style="max-width:480px;margin:16px auto 0;font-size:12px;line-height:1.5;color:#8a8782">${options.footer}</p>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}


// ------------------------------------------
// INVITED TO A PROJECT
// ------------------------------------------
//
// Two cases with different buttons: somebody with
// an account is already in the project and only
// needs to open it; somebody without one joins
// when they sign up with this address.
//

export function projectInviteEmail(options: {
  to: string;

  // A display name the inviter chose, which is
  // cleaned of links. Absent, their sign-in email
  // is shown as it is - that one is real, and
  // stripping its domain would mangle it.
  inviterName?: string | null;
  inviterEmail?: string | null;

  projectName: string;
  site: string;
  hasAccount: boolean;
}): Email {
  const inviter = options.inviterName?.trim()
    ? tidy(options.inviterName)
    : shorten(options.inviterEmail?.trim() || "Someone", 80);
  const project = tidy(options.projectName);

  const url = options.hasAccount
    ? `${options.site}/`
    : `${options.site}/login?mode=signup`;

  const subject = options.hasAccount
    ? `${inviter} added you to ${project} on Teamski`
    : `${inviter} invited you to ${project} on Teamski`;

  const lead = options.hasAccount
    ? `${inviter} added you to the project “${project}”. It is in your project list now.`
    : `${inviter} invited you to join the project “${project}” on Teamski, where their team works together with AI agents.`;

  const next = options.hasAccount
    ? ""
    : `Sign up with this email address (${options.to}) and you will be in the project straight away.`;

  const footer = `You received this because ${inviter} entered your email address in Teamski. If you did not expect it, you can ignore this email.`;

  return {
    to: options.to,
    subject,
    replyTo: options.inviterEmail ?? undefined,

    html: layout({
      heading: escapeHtml(
        options.hasAccount
          ? `You were added to ${project}`
          : `Join ${project} on Teamski`
      ),

      body: [lead, next]
        .filter(Boolean)
        .map((line) => `<p style="margin:0 0 10px">${escapeHtml(line)}</p>`)
        .join(""),

      button: {
        label: options.hasAccount ? "Open Teamski" : "Accept invite",
        url: escapeHtml(url),
      },

      footer: escapeHtml(footer),
    }),

    text: [
      options.hasAccount
        ? `You were added to ${project}`
        : `Join ${project} on Teamski`,
      "",
      lead,
      next,
      "",
      `${options.hasAccount ? "Open Teamski" : "Accept invite"}: ${url}`,
      "",
      footer,
    ]
      .filter((line, index, all) => !(line === "" && all[index - 1] === ""))
      .join("\n"),
  };
}


// ------------------------------------------
// TEAM PLAN RENEWAL REMINDER
// ------------------------------------------
//
// Goes to the project owner - the only person billed
// - a few days before the Team plan lapses, and once
// more if it already has. Never asks for a card in
// the email; the button opens Teamski, where the
// owner renews through the payment provider.

export function renewalReminderEmail(options: {
  to: string;
  projectName: string;
  site: string;

  // Pre-formatted in the owner's currency, e.g. "₹1,550".
  price: string;
  includedMembers: number;

  // Already formatted, e.g. "16 Oct 2026".
  renewsOn: string;

  // Days until it lapses; 0 or less means it already has.
  daysLeft: number;

  // A free trial ending, not a paid plan renewing - so
  // the words are "upgrade", not "renew".
  trial?: boolean;
}): Email {
  const project = tidy(options.projectName);
  const lapsed = options.daysLeft <= 0;
  const trial = Boolean(options.trial);

  const when = lapsed
    ? "has ended"
    : options.daysLeft === 1
      ? "ends tomorrow"
      : `ends in ${options.daysLeft} days`;

  const thing = trial ? "free trial" : "Team plan";

  const subject = lapsed
    ? trial
      ? `Your free trial of “${project}” has ended`
      : `The Team plan for “${project}” has ended`
    : trial
      ? `Your free trial of “${project}” ${when}`
      : `Your Team plan for “${project}” ${when}`;

  const heading = lapsed
    ? `“${project}” is back on Free`
    : `“${project}” — ${trial ? "trial" : "Team"} ${when}`;

  const lead = lapsed
    ? `The ${thing} for “${project}” ended on ${options.renewsOn}. Teamski's paid plan is now Pro, per person: “${project}” is a Pro project, so everyone who works in it needs Pro. Anyone who hasn't had Pro gets a free trial first.`
    : `The ${thing} for “${project}” ${when}, on ${options.renewsOn}. After that, Teamski's paid plan is Pro, per person: “${project}” becomes a Pro project, and everyone who works in it needs Pro. You can also switch it to Free in Settings → Plan.`;

  const priceLine = `Pro is ${options.price} per person / month.`;

  const footer = `You’re getting this because you own “${project}” on Teamski. Nothing is charged unless you buy Pro.`;

  const buttonLabel = "Get Pro";

  const url = `${options.site}/`;

  return {
    to: options.to,
    subject,

    html: layout({
      heading: escapeHtml(heading),

      body: [lead, priceLine]
        .map(
          (line) =>
            `<p style="margin:0 0 10px">${escapeHtml(line)}</p>`
        )
        .join(""),

      button: { label: buttonLabel, url },
      footer: escapeHtml(footer),
    }),

    text: [
      heading,
      "",
      lead,
      priceLine,
      "",
      `${buttonLabel}: ${url}`,
      "",
      footer,
    ].join("\n"),
  };
}


// ------------------------------------------
// YOUR PRO ENDING
// ------------------------------------------
//
// A person's own Pro (lib/payments/seats.ts) ending in
// a few days: their trial, a code's free months, or a
// paid month.

export function seatReminderEmail(options: {
  to: string;
  site: string;
  // e.g. "₹369"
  price: string;
  // e.g. "16 Oct 2026"
  endsOn: string;
  daysLeft: number;
  // "trial" | "promo" | "razorpay"
  kind: string;
}): Email {
  const lapsed = options.daysLeft <= 0;

  const when = lapsed
    ? "has ended"
    : options.daysLeft === 1
      ? "ends tomorrow"
      : `ends in ${options.daysLeft} days`;

  const what =
    options.kind === "trial"
      ? "Your Pro free trial"
      : options.kind === "promo"
        ? "Your free Pro"
        : "Your Pro";

  const subject = `${what} ${when}`;

  const lead = lapsed
    ? `${what} ended on ${options.endsOn}. In Pro projects, you'll be asked to buy Pro or leave. Free projects keep working as they are.`
    : `${what} ${when}, on ${options.endsOn}. ${
        options.kind === "razorpay" ? "Add another month" : "Buy Pro"
      } to keep working in Pro projects, with the faster AI, higher daily limits, your own keys and connected apps.`;

  const priceLine = `Pro is ${options.price} per person / month.`;

  const footer = "You’re getting this because you have Pro on Teamski. If you’d rather stay on Free, ignore this: nothing will be charged.";

  const buttonLabel = options.kind === "razorpay" ? "Renew Pro" : "Get Pro";
  const url = `${options.site}/`;

  return {
    to: options.to,
    subject,

    html: layout({
      heading: escapeHtml(subject),
      body: [lead, priceLine].map((line) => `<p style="margin:0 0 10px">${escapeHtml(line)}</p>`).join(""),
      button: { label: buttonLabel, url },
      footer: escapeHtml(footer),
    }),

    text: [subject, "", lead, priceLine, "", `${buttonLabel}: ${url}`, "", footer].join("\n"),
  };
}


// ------------------------------------------
// COMING-BACK NUDGE
// ------------------------------------------
//
// Goes once to someone who created an account, had a
// look, and did not come back after a couple of days.
// No promises, no pressure - just a reminder of what
// Teamski is for, and the one button that reopens it.
// Same plain black-and-white layout as every other
// email here.

export function winbackEmail(options: {
  to: string;
  site: string;

  // The name they chose, if any, cleaned of links. A
  // blank one just drops the greeting - better no name
  // than a wrong one.
  name?: string | null;
}): Email {
  const name = options.name?.trim()
    ? tidy(options.name, 40)
    : "";

  const greeting = name ? `Hi ${name},` : "Hi,";

  const heading = "Your team's AI is still here";

  const lead = [
    greeting,
    "You started an account on Teamski and then it went quiet - so here's the two-line version of what it's for.",
    "Teamski is one AI teammate the whole group shares: it sits in your channels, remembers the project, and does the work alongside everyone. Point it at a group assignment, a hackathon build, product research, a launch plan - anything you'd normally split across a dozen chats. It's free to start, and Pro comes with a 7-day free trial.",
    "Open it, make a project, drop in your first message. That's the whole setup.",
  ];

  const footer =
    "You're getting this once because you signed up for Teamski. If it's not for you, just ignore this - we won't email again.";

  const url = `${options.site}/`;

  return {
    to: options.to,
    subject: "Your team's AI is waiting on Teamski",

    html: layout({
      heading: escapeHtml(heading),

      body: lead
        .map(
          (line) =>
            `<p style="margin:0 0 10px">${escapeHtml(line)}</p>`
        )
        .join(""),

      button: { label: "Open Teamski", url },
      footer: escapeHtml(footer),
    }),

    text: [heading, "", ...lead, "", `Open Teamski: ${url}`, "", footer].join(
      "\n"
    ),
  };
}


// ------------------------------------------
// THE DESKTOP APP AND TEAMSKI CODE
// ------------------------------------------
//
// A one-off product update to everyone with an account
// (scripts/send-desktop-launch.mts), in the website's own
// look rather than the plain layout the transactional
// emails use: the dark ground, the #c96442 accent, the
// white logo and the Teamski Code demo. Tables and inline
// styles only, so Gmail, Outlook and Apple Mail agree.
// The honest catch - an early, unsigned build - stays.

// Public files in the GitHub repo, so the email doesn't
// depend on a site deploy.
const EMAIL_ASSETS = "https://raw.githubusercontent.com/janakrathi/Teamski/main";

export function desktopLaunchEmail(options: {
  to: string;
  site: string;
  name?: string | null;
}): Email {
  const name = options.name?.trim() ? tidy(options.name, 40) : "";

  const url = `${options.site}/download`;
  const news = `${options.site}/download#new`;

  const greeting = name ? `Hi ${escapeHtml(name)},` : "Hi,";

  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";

  const features: [string, string][] = [
    ["Finds its way around your code", "Searches and reads the repo, and follows your AGENTS.md."],
    ["Every edit is a diff you approve", "Nothing changes until you say so, and any step can be undone."],
    ["Runs your tests until they pass", "Builds, git and dev servers too - in a sandbox, offline by default."],
    ["Your keys, not ours", "A free Groq or Gemini key is enough, or run models on your own machine. Your code never touches our servers."],
  ];

  const featureRows = features
    .map(
      ([title, body]) => `
              <tr>
                <td width="34" valign="top" style="padding:0 0 18px">
                  <div style="width:24px;height:24px;border-radius:8px;background:#3a241c;color:#e08a66;font-size:13px;font-weight:700;line-height:24px;text-align:center">&#10003;</div>
                </td>
                <td valign="top" style="padding:0 0 18px">
                  <div style="font-size:15px;font-weight:600;color:#f2efea;line-height:1.4">${escapeHtml(title)}</div>
                  <div style="font-size:13.5px;color:#a8a49e;line-height:1.55;padding-top:2px">${escapeHtml(body)}</div>
                </td>
              </tr>`
    )
    .join("");

  const html = `<!doctype html>
<html>
  <head>
    <meta name="color-scheme" content="dark">
    <meta name="supported-color-schemes" content="dark">
  </head>
  <body style="margin:0;padding:0;background:#0a0a09;font-family:${font};color:#f2efea">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0">Open a folder, ask for a fix, approve the diff. Free for Windows and Mac.</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0a0a09;padding:32px 14px">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">

            <tr>
              <td style="padding:0 6px 20px">
                <table role="presentation" cellpadding="0" cellspacing="0"><tr>
                  <td valign="middle"><img src="${EMAIL_ASSETS}/public/logo-white-128.png" width="28" height="28" alt="" style="display:block;border:0"></td>
                  <td valign="middle" style="padding-left:10px;font-size:18px;font-weight:700;color:#ffffff;letter-spacing:-0.3px">Teamski</td>
                </tr></table>
              </td>
            </tr>

            <tr>
              <td style="background:#121210;border:1px solid #2a2a26;border-radius:20px;overflow:hidden">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                  <tr>
                    <td style="padding:34px 32px 8px">
                      <span style="display:inline-block;background:#3a241c;color:#f0a383;font-size:11px;font-weight:700;letter-spacing:1.4px;padding:6px 11px;border-radius:999px">NEW &middot; WINDOWS &amp; MAC</span>
                      <div style="font-size:32px;line-height:1.15;font-weight:800;letter-spacing:-1px;color:#ffffff;padding-top:18px">Teamski can<br><span style="color:#c96442">write code</span> now.</div>
                      <div style="font-size:15px;line-height:1.65;color:#a8a49e;padding-top:14px">${greeting} Teamski Code is a coding agent in our new desktop app. Open a folder, tell it what's broken, and it does the work - it just asks you before changing anything.</div>
                    </td>
                  </tr>

                  <tr>
                    <td style="padding:22px 20px 6px">
                      <a href="${url}" style="text-decoration:none">
                        <img src="${EMAIL_ASSETS}/docs/assets/teamski-code-email.gif" width="520" alt="Teamski Code fixing a failing test: it searches the code, shows the fix as a diff to approve, and runs the tests until they pass" style="display:block;width:100%;max-width:520px;height:auto;border:1px solid #2a2a26;border-radius:14px">
                      </a>
                    </td>
                  </tr>

                  <tr>
                    <td style="padding:26px 32px 6px">
                      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${featureRows}
                      </table>
                    </td>
                  </tr>

                  <tr>
                    <td align="center" style="padding:6px 32px 10px">
                      <a href="${url}" style="display:inline-block;background:#c96442;color:#ffffff;text-decoration:none;font-size:15px;font-weight:700;padding:14px 26px;border-radius:12px">Download for Windows or Mac &rarr;</a>
                    </td>
                  </tr>
                  <tr>
                    <td align="center" style="padding:4px 32px 26px;font-size:13px;color:#7a7671">
                      Free &middot; sign in with your Teamski account &middot; <a href="${news}" style="color:#e08a66;text-decoration:none">what's new</a>
                    </td>
                  </tr>

                  <tr>
                    <td style="padding:0 32px 30px">
                      <div style="background:#181815;border:1px solid #2a2a26;border-radius:12px;padding:14px 16px;font-size:13px;line-height:1.6;color:#a8a49e">
                        <span style="color:#f2efea;font-weight:600">Heads up:</span> it's an early build and isn't code-signed yet, so Windows or macOS will be a little cautious the first time you open it. The download page has the one-step fix.
                      </div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <tr>
              <td align="center" style="padding:22px 20px 0;font-size:12px;line-height:1.6;color:#5c5a56">
                You're getting this one-off product update because you have a Teamski account.<br>
                <a href="${options.site}" style="color:#7a7671;text-decoration:none">teamski.in</a> &middot; <a href="https://github.com/janakrathi/Teamski" style="color:#7a7671;text-decoration:none">open source on GitHub</a>
              </td>
            </tr>

          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const text = [
    "Teamski can write code now.",
    "",
    `${name ? `Hi ${name},` : "Hi,"} Teamski Code is a coding agent in our new desktop app for Windows and Mac. Open a folder, tell it what's broken, and it does the work - it just asks you before changing anything.`,
    "",
    ...features.map(([title, body]) => `- ${title}: ${body}`),
    "",
    `Download for Windows or Mac: ${url}`,
    "Free, and you sign in with your Teamski account.",
    "",
    "Heads up: it's an early build and isn't code-signed yet, so Windows or macOS will be a little cautious the first time. The download page has the one-step fix.",
    "",
    "You're getting this one-off product update because you have a Teamski account.",
  ].join("\n");

  return {
    to: options.to,
    subject: "Teamski can write code now",
    html,
    text,
  };
}


// ------------------------------------------
// NEW ENTERPRISE ENQUIRY
// ------------------------------------------
//
// Goes to the Teamski team when someone fills in the
// "Contact sales" form, as a backup to the Google
// Sheet - a lead is never lost because the sheet was
// down. Every field was typed by a stranger, so all of
// it is escaped, and replying goes straight to them.

export function enterpriseLeadEmail(options: {
  to: string;
  site: string;
  lead: {
    name: string;
    email: string;
    company: string;
    role: string;
    teamSize: string;
    phone: string;
    country: string;
    needs: string;
  };
}): Email {
  const { lead } = options;

  const company = tidy(lead.company);

  const rows: [string, string][] = [
    ["Name", lead.name],
    ["Email", lead.email],
    ["Company", lead.company],
    ["Role", lead.role || "—"],
    ["Team size", lead.teamSize],
    ["Phone", lead.phone || "—"],
    ["Country", lead.country || "—"],
  ];

  const table = rows
    .map(
      ([label, value]) =>
        `<tr><td style="padding:3px 12px 3px 0;color:#8a8782;white-space:nowrap;vertical-align:top">${escapeHtml(
          label
        )}</td><td style="padding:3px 0;color:#1a1a18">${escapeHtml(
          value
        )}</td></tr>`
    )
    .join("");

  const needs = escapeHtml(lead.needs).replace(/\n/g, "<br>");

  const url = `${options.site}/admin`;

  return {
    to: options.to,
    subject: `Enterprise enquiry: ${company} (${lead.teamSize})`,
    replyTo: lead.email,

    html: layout({
      heading: escapeHtml(`New enterprise enquiry from ${company}`),

      body: `<table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px;line-height:1.5">${table}</table><p style="margin:16px 0 6px;color:#8a8782">What they need</p><p style="margin:0">${needs}</p>`,

      button: { label: "Open Teamski", url },

      footer: escapeHtml(
        "Sent from the Contact sales form on teamski.in. Reply to this email to answer them directly."
      ),
    }),

    text: [
      `New enterprise enquiry from ${company}`,
      "",
      ...rows.map(([label, value]) => `${label}: ${value}`),
      "",
      "What they need:",
      lead.needs,
    ].join("\n"),
  };
}


// The front page's "Contact us" form, as a backup to
// the Google Sheet. Everything was typed by a stranger,
// so it is all escaped, and replying goes straight to
// them.

export function contactMessageEmail(options: {
  to: string;
  site: string;
  message: {
    name: string;
    email: string;
    topic: string;
    message: string;
  };
}): Email {
  const { message } = options;

  const name = tidy(message.name);

  const rows: [string, string][] = [
    ["Name", message.name],
    ["Email", message.email],
    ["About", message.topic],
  ];

  const table = rows
    .map(
      ([label, value]) =>
        `<tr><td style="padding:3px 12px 3px 0;color:#8a8782;white-space:nowrap;vertical-align:top">${escapeHtml(
          label
        )}</td><td style="padding:3px 0;color:#1a1a18">${escapeHtml(
          value
        )}</td></tr>`
    )
    .join("");

  const body = escapeHtml(message.message).replace(/\n/g, "<br>");

  return {
    to: options.to,
    subject: `Contact: ${message.topic} from ${name}`,
    replyTo: message.email,

    html: layout({
      heading: escapeHtml(`New message from ${name}`),

      body: `<table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px;line-height:1.5">${table}</table><p style="margin:16px 0 6px;color:#8a8782">Message</p><p style="margin:0">${body}</p>`,

      button: { label: "Open Teamski", url: `${options.site}/admin` },

      footer: escapeHtml(
        "Sent from the Contact us form on teamski.in. Reply to this email to answer them directly."
      ),
    }),

    text: [
      `New message from ${name}`,
      "",
      ...rows.map(([label, value]) => `${label}: ${value}`),
      "",
      "Message:",
      message.message,
    ].join("\n"),
  };
}
