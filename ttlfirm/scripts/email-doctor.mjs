#!/usr/bin/env node
/**
 * Finds out why email isn't arriving.
 *
 *   node scripts/email-doctor.mjs                 # check the configuration
 *   node scripts/email-doctor.mjs --send you@…    # actually send a test
 *
 * The site sends through Resend (resend.com), an HTTPS API. There is no SMTP
 * server, no port 587, no username and password — if anyone is looking at SMTP
 * settings they are looking in the wrong place.
 *
 * It used to send through Azure Communication Services. That stopped working
 * in December 2026 when the Azure subscription behind it lapsed and took the
 * resource with it, and it had been sending from an Azure-managed test domain
 * the whole time. Both problems go away with a verified domain of the firm's
 * own.
 *
 * What can actually be wrong now, in the order it usually is:
 *
 *  1. RESEND_API_KEY is set locally but not on Vercel. `.env.local` is never
 *     deployed; Vercel needs its own copy and a redeploy after.
 *  2. The `from` address is on a domain that is not verified in Resend, or is
 *     verified but its DNS records were later changed. Resend rejects it.
 *  3. The domain was added in Resend but its DNS records were never added at
 *     Squarespace, so verification never completed.
 *  4. It sent, and went to Junk. Far less likely from a verified domain than
 *     it was from azurecomm.net, but worth checking once.
 */
import { Resend } from "resend";
import { loadEnv } from "./load-env.mjs";

loadEnv();

const c = {
  ok: (s) => `\x1b[32m${s}\x1b[0m`,
  bad: (s) => `\x1b[31m${s}\x1b[0m`,
  warn: (s) => `\x1b[33m${s}\x1b[0m`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  b: (s) => `\x1b[1m${s}\x1b[0m`,
};

const API_KEY = process.env.RESEND_API_KEY;
const FROM =
  process.env.LEAD_FROM_EMAIL ||
  "The Turuchi Law Firm <website@send.turuchilawfirm.com>";
const RECIPIENT = process.env.LEAD_RECIPIENT_EMAIL || "info@turuchilawfirm.com";

const sendIndex = process.argv.indexOf("--send");
const sendTo = sendIndex > -1 ? process.argv[sendIndex + 1] : null;

console.log(c.b("\nEmail doctor — Resend\n"));

/* ------------------------------------------------------------ 1. the vars */
let fatal = false;

if (!API_KEY) {
  console.log(`${c.bad("MISSING")}  RESEND_API_KEY`);
  fatal = true;
} else if (!API_KEY.startsWith("re_")) {
  console.log(`${c.bad("WRONG")}    RESEND_API_KEY does not start with "re_".`);
  console.log(`          ${c.dim("That is not a Resend key — check what was pasted.")}`);
  fatal = true;
} else {
  console.log(`${c.ok("SET")}      RESEND_API_KEY  ${API_KEY.slice(0, 6)}…`);
}

console.log(`${c.ok("SET")}      LEAD_FROM_EMAIL  ${FROM}`);

// The address inside the angle brackets is the part that must be on a
// verified domain; the display name in front of it is free text.
const fromEmail = (FROM.match(/<([^>]+)>/)?.[1] || FROM).trim();
const fromDomain = fromEmail.split("@")[1] || "";

if (!fromDomain) {
  console.log(`${c.bad("WRONG")}    Could not read a domain out of LEAD_FROM_EMAIL.`);
  console.log(`          ${c.dim('Expected: Name <someone@send.turuchilawfirm.com>')}`);
  fatal = true;
} else if (fromDomain.endsWith("resend.dev")) {
  console.log(
    `          ${c.warn("This is Resend's shared test domain.")} It only delivers to the\n` +
      `          address that owns the Resend account, so a real enquiry to the firm\n` +
      `          will silently go nowhere. Fine for a first smoke test, not for live.`
  );
} else {
  console.log(
    `          ${c.dim(`Sending domain: ${fromDomain} — it must show as Verified in`)}\n` +
      `          ${c.dim("resend.com → Domains, with its DNS records still in place at Squarespace.")}`
  );
}

console.log(`${c.dim(`          Enquiries are addressed to ${RECIPIENT}`)}\n`);

if (fatal) {
  console.log(c.bad("Cannot go further until those are set.\n"));
  console.log("Locally they belong in .env.local. On Vercel they go in");
  console.log("Settings → Environment Variables, and the site has to be redeployed");
  console.log("afterwards — .env.local is never uploaded.\n");
  process.exit(1);
}

if (!sendTo) {
  console.log(c.b("Configuration looks sane. To prove it end to end:\n"));
  console.log(c.dim("  node scripts/email-doctor.mjs --send your@email.com\n"));
  console.log("That sends a real message and prints Resend's own error if it fails.\n");
  process.exit(0);
}

/* -------------------------------------------------------- 2. actually send */
console.log(c.b(`Sending a test to ${sendTo}…\n`));

const started = Date.now();

try {
  const resend = new Resend(API_KEY);

  // Note: the SDK resolves with { data, error } rather than throwing on a
  // rejected send. `error` being set IS the failure — the same trap the route
  // itself has to handle.
  const { data, error } = await resend.emails.send({
    from: FROM,
    to: [sendTo],
    subject: "Turuchi Law Firm — email test",
    text:
      "If you are reading this, Resend is working and the website's contact " +
      "forms can send.",
  });

  const seconds = ((Date.now() - started) / 1000).toFixed(1);

  if (error) {
    console.log(`${c.bad("FAILED")}    ${error.name || "error"}`);
    console.log(`          ${error.message}\n`);

    const text = `${error.name} ${error.message}`.toLowerCase();

    if (text.includes("api key") || text.includes("unauthorized") || text.includes("restricted")) {
      console.log("That is an authentication failure. Either the key is wrong, it was");
      console.log("revoked, or it is a read-only key. Create a new one at");
      console.log("resend.com → API Keys with Sending access.\n");
    } else if (text.includes("domain") || text.includes("not verified") || text.includes("from")) {
      console.log(`Resend will not send from ${c.b(fromEmail)}. Check:`);
      console.log(`  1. ${fromDomain} is listed at resend.com → Domains`);
      console.log("  2. it shows Verified, not Pending — if Pending, the DNS records");
      console.log("     are missing or wrong at Squarespace");
      console.log("  3. in Squarespace you entered only the subdomain part in the Host");
      console.log("     field; it appends turuchilawfirm.com for you\n");
    } else if (text.includes("rate") || text.includes("limit") || text.includes("quota")) {
      console.log("Rate limited or over the plan's daily allowance. The free tier is");
      console.log("generous for a contact form, so this usually means a loop somewhere");
      console.log("rather than real volume.\n");
    } else if (text.includes("recipient") || text.includes("invalid")) {
      console.log("Resend rejected an address. Note the route also sets replyTo from");
      console.log("whatever the visitor typed — one malformed address there fails the");
      console.log("whole send.\n");
    }
    process.exit(1);
  }

  console.log(`${c.ok("ACCEPTED")}  Resend took the message in ${seconds}s.`);
  console.log(`          Email id: ${c.dim(data?.id || "(none returned)")}\n`);
  console.log("Accepted is not the same as delivered. If it has not arrived:");
  console.log("  · check Junk, and Quarantine if the inbox is Microsoft 365");
  console.log("  · open resend.com → Emails; it shows delivered / bounced / complained");
  console.log("    per message, which is the definitive answer\n");
} catch (thrown) {
  console.log(`${c.bad("FAILED")}    ${thrown.message}\n`);
  console.log("That is the request itself failing rather than Resend rejecting it —");
  console.log("network, DNS or a firewall, not configuration.\n");
  process.exit(1);
}
