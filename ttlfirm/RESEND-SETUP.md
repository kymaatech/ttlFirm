# Switching the contact form to Resend

The site's contact form stopped sending on **3 December 2026**. Azure Communication
Services rejected every send with `Denied by the resource provider` — the Azure
subscription behind it is gone (the portal shows zero subscriptions in the firm's
directory). It is not a password, a code, or a DNS problem. There is nothing to fix
on the Azure side; the account it lived in no longer exists.

This replaces it with Resend. Her mailbox is untouched — Resend only *sends*. The
enquiry still arrives at `info@turuchilawfirm.com`, exactly as before, and she can
still hit Reply to answer the person who filled in the form.

Four failed submissions from two people between 3 and 14 December. See the last
section.

---

## Step 1 — Create the Resend account

1. Go to **resend.com** and sign up (the free tier covers 3,000 emails/month and
   100/day — far more than this form will ever use).
2. In the left sidebar, click **Domains** → **Add Domain**.
3. Enter exactly this, including the `send.` part:

   ```
   send.turuchilawfirm.com
   ```

4. Region: **us-east-1** is fine.

### Why `send.` and not the bare domain

A domain can only have **one** SPF record. If `turuchilawfirm.com` already has one
(it will, if her mailbox is Microsoft 365 or Google Workspace), adding a second one
breaks email authentication for her *actual mailbox*. Sending from a subdomain gives
Resend its own SPF record and never touches the root. Her inbox keeps working
whatever happens here.

---

## Step 2 — Add the DNS records at Squarespace

Resend will show you three records. Go to:

**Squarespace → Domains → turuchilawfirm.com → DNS → DNS Settings → Custom Records → Add Record**

### ⚠️ The one trap

**Squarespace appends the domain to the Host field automatically.** If Resend shows
you a host of `resend._domainkey.send.turuchilawfirm.com`, you must type only:

```
resend._domainkey.send
```

If you paste the full thing, Squarespace turns it into
`resend._domainkey.send.turuchilawfirm.com.turuchilawfirm.com` and the domain will
never verify. This is the single most common reason a Resend domain sits on
"Pending" forever.

Strip `.turuchilawfirm.com` off the end of every host value Resend gives you.

### The three records

| Type | Host (what you type at Squarespace) | Value |
|---|---|---|
| MX | `send` | `feedback-smtp.us-east-1.amazonses.com` (priority 10) |
| TXT | `send` | `v=spf1 include:amazonses.com ~all` |
| TXT | `resend._domainkey.send` | the long `p=MIGf...` key Resend shows you |

Copy the values from Resend's own screen rather than from this table — the DKIM key
is unique to the account, and Resend occasionally changes the MX host by region.

Then click **Verify DNS Records** in Resend. Squarespace usually propagates in a few
minutes; it can take up to an hour. Keep clicking Verify.

---

## Step 3 — Create the API key

In Resend: **API Keys** → **Create API Key**.

- Name: `turuchilawfirm-site`
- Permission: **Sending access**
- Domain: `send.turuchilawfirm.com`

It shows the key **once**. It starts with `re_`. Copy it somewhere safe.

**Do not paste this key into a chat, a commit, or a screenshot.** Put it straight
into Vercel in step 5. If it ever leaks, delete it in Resend and make a new one —
takes ten seconds.

---

## Step 4 — Update the code

Two files from the tarball go into the project:

| File | Goes to |
|---|---|
| `app/api/email/route.js` | `app/api/email/route.js` (replaces the Azure version) |
| `scripts/email-doctor.mjs` | `scripts/email-doctor.mjs` (new file) |

Then, in PowerShell, from the project folder:

```powershell
npm install resend
npm uninstall @azure/communication-email
```

The first adds the Resend library. The second removes the Azure one, which nothing
uses any more. Both are quick.

---

## Step 5 — Set the environment variables

### On Vercel (this is what makes the live site work)

**Vercel → ttl-firm → Settings → Environment Variables**

Add these three, ticked for **Production, Preview and Development**:

| Name | Value |
|---|---|
| `RESEND_API_KEY` | the `re_...` key from step 3 |
| `LEAD_FROM_EMAIL` | `The Turuchi Law Firm <website@send.turuchilawfirm.com>` |
| `LEAD_RECIPIENT_EMAIL` | `info@turuchilawfirm.com` |

Then **delete** these — they are dead weight and one of them is a credential for an
account that no longer exists:

- `ACS_CONNECTION_STRING`
- `SENDER_EMAIL_ADDRESS`
- `MICROSOFT_TENANT_ID`
- `MICROSOFT_SECRET_ID`
- `MICROSOFT_CLIENT_ID`

The three `MICROSOFT_*` ones are leftovers from an even earlier email attempt that
pre-dates Azure Communication Services. Nothing in the code reads them.

The `website@` part of the from-address doesn't need to be a real mailbox. Resend
will send as any address on a verified domain. Replies don't go there — the route
sets `replyTo` to the visitor's own email, so Reply goes to the lead.

### Locally (only needed to run the doctor on your machine)

Add the same three lines to `.env.local` in the project root:

```
RESEND_API_KEY=re_your_key_here
LEAD_FROM_EMAIL=The Turuchi Law Firm <website@send.turuchilawfirm.com>
LEAD_RECIPIENT_EMAIL=info@turuchilawfirm.com
```

`.env.local` is already in `.gitignore`, so it won't be committed.

---

## Step 6 — Redeploy

Environment variables only take effect on a **new** deployment. Changing them does
not update the running site.

Either push the code (`git push`, which also deploys), or in Vercel go to
**Deployments → the most recent one → ⋯ → Redeploy**.

---

## Step 7 — Test it

From the project folder in PowerShell:

```powershell
node scripts/email-doctor.mjs
```

That checks the configuration without sending anything. Then:

```powershell
node scripts/email-doctor.mjs --send your@email.com
```

That sends a real test email to you. If it fails, the doctor tells you *which* of the
usual causes it is — bad key, unverified domain, rate limit — rather than just
printing an error code.

Finally, fill in the contact form on the live site and confirm it lands in
`info@turuchilawfirm.com`. Check the spam folder on the first one; a brand-new
sending domain has no reputation yet, and that settles after a handful of real sends.

---

## What changed in the code, and the one thing that matters

The route is the same route. `resolveRecipient()` still reads
`siteSettings.contact.leadEmail` from Sanity first and falls back to the env var. The
intake rows (case type, incident date, seen a doctor, preferred language) still only
appear when filled. The A2P consent block still records IP, user agent and timestamp
for the SMS opt-in. The navy-and-amber template is untouched. Only the transport
changed.

One real difference, and it's the reason I didn't just swap the import:

**The Resend SDK does not throw when a send fails.** It returns `{ data, error }`,
and `error` being set is the failure. The obvious way to port the Azure code — wrap
it in `try`/`catch` and assume success if nothing throws — would treat every rejected
send as a success and show the visitor a thank-you page for a message nobody
received. That is exactly the failure mode that hid this outage for eleven days. The
new route checks `error` explicitly and returns a 500; the `catch` is only there for
the network itself falling over.

---

## The four lost enquiries

Between 3 and 14 December, two people submitted the form and the email never sent.
I have not been able to confirm what the form showed them — if it displayed a
thank-you, those two believe they have contacted a lawyer, and the firm does not
know they exist.

Worth recovering. In Vercel, **Logs** → filter on `/api/email` → set the range to
3–14 December. The route logs the failure but not the message body, so you may only
get timestamps and IPs rather than names. If a name or number is in there, she should
call them and apologise for the website. Eleven days of silence after reaching out to
a personal injury firm is the kind of thing a person remembers.

Once the form is confirmed working, it's also worth checking whether the submit
handler shows a failure state at all. If it doesn't, that's the next fix — a form
that silently swallows errors will hide the next outage just as well as it hid this
one.
