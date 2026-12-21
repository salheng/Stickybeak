# DeleteBot

Static site. No build step, no backend, no storage. Brief: `~/Desktop/deletebot.txt`.

## Run it

    cd deletebot
    python3 -m http.server 8080 --bind 127.0.0.1
    open http://localhost:8080          # real page
    open "http://localhost:8080/?demo"  # demo with made-up companies

## Settings: `js/config.js`

| Setting | Default | |
|---|---|---|
| `GOOGLE_CLIENT_ID` | `''` | Paste your OAuth Web client ID. Authorised JavaScript origin: `http://localhost:8080`. |
| `MICROSOFT_CLIENT_ID` | `''` | Paste your Microsoft Entra app's Application (client) ID, for Outlook. Empty: Connect Outlook says this copy isn't set up for Outlook. See Microsoft setup below. |
| `MAX_OUTLOOK_MESSAGES` | `1000000` | Most Outlook emails to list, newest first. Listing is cheap: 1,000 per request. |
| `SENDING_ENABLED` | `true` | On: emails are really sent from the person's own mailbox. Off: the whole journey runs and shows what would be sent, nothing is sent and the send permission is never asked for. |
| `TEST_RECIPIENT` | `''` | `''`: emails go to the real companies. If set, every email goes to this address instead. `'self'` means the address you sign in with (its +deletebot form), so no personal address sits in this public file. |
| `WATCH_MINUTES` | `10` | After sending, keep access this long and watch for instant replies (bounces, "I've left", "not monitored") so the request can go to the right address straight away. `0` turns it off. Gmail only. |
| `LIMITED_MODE` | `false` | Asks for `gmail.metadata` only: full scan, no member numbers, no folder, no Check my replies. |
| `PER_COMPANY` | `3` | Emails read per company in step 1 of the scan (the companies on our list). Step 2 then looks through every other sender. |
| `BODIES_PER_COMPANY` | `2` | Full emails opened per matched company, to look for a member number. |
| `MAX_MESSAGES` | `10000` | Limited mode only: how many of the newest Gmail emails to read. |
| `REVIEW_ADDRESS` | `''` | **Placeholder.** Our shared-replies address. Empty hides the "Help make DeleteBot better?" question. |
| `SERVICE_URL` | `''` | **Placeholder.** The summary and check-in service. Also replace `https://service.deletebot-placeholder.invalid` in the CSP in `index.html`. |
| `SUMMARY_DOMAIN` | `''` | **Placeholder.** Domain our summary is DKIM-signed with. Empty means the second visit uses Sent mail only. |

Google Cloud setup: create a project, enable the Gmail API, set the OAuth consent screen to Testing, add yourself as a test user, add scopes `gmail.readonly`, `gmail.send`, `gmail.labels` and `gmail.settings.basic`, then create a Web application client.

Microsoft setup (for Outlook): in the Microsoft Entra admin centre, go to App registrations, New registration. Supported account types: "Accounts in any organizational directory and personal Microsoft accounts". Platform: "Single-page application", redirect URI `http://localhost:8080/ms-done.html` (add the live address's `/ms-done.html` later). Under API permissions, add Microsoft Graph delegated permissions `User.Read`, `Mail.Read` and `Mail.Send`. No client secret. Copy the Application (client) ID into `MICROSOFT_CLIENT_ID`. Sign-in asks for `User.Read Mail.Read`; `Mail.Send` is asked for only when the person presses Send.

Providers: Gmail and Outlook get the scan. Yahoo, iCloud and others don't: they only offer IMAP, which a browser can't use without a relay server that would see email content. Those people use "Pick companies yourself" and choose how to send: Gmail, Outlook.com or Yahoo Mail (webmail compose links in a new tab) or "My email app" (`mailto:`). It's guessed from their address (`providerFor()` in `js/lib.js`) and they can change it.

## Files

- `index.html`, `css/styles.css`: the demo's screens and CSS, plus the picker, sending, problem screens and footer.
- `js/lib.js`: grouping, matching, member numbers, email wording, MIME, the send queue. No DOM. Tested in Node.
- `js/gmail.js`: Gmail API (paging, limited parallel requests, retry on 429/5xx, body reading).
- `js/outlook.js`: Outlook through Microsoft Graph, with the same methods as `js/gmail.js`. Lists the whole mailbox once (1,000 per request, no drafts, Deleted Items or Junk) and answers the scan's Gmail-style searches from that list in the tab. Checks for an unsubscribe header once per sending address, reads attachment names only for sent emails with attachments, and opens a few full emails per company for member numbers. Up to 4 requests at once, waits when Graph says Retry-After. No folder support yet.
- `js/mslogin.js`: Microsoft sign-in in a pop-up. Authorisation code with PKCE, no secret, no refresh token. Keeps only the access token, in memory. Microsoft has no way for an app to cancel the token, so it links to account.microsoft.com/privacy/app-access (personal) and myapplications.microsoft.com (work or school).
- `ms-done.html`: the blank page the Microsoft pop-up returns to. No script; `js/mslogin.js` reads the code from its address and closes it.
- `js/app.js`: first visit: screens, Google and Microsoft sign-in, share question, fast scan, references, DeleteBot folder, summary and check-in choices. The token is in memory only.
- `js/visit2.js`: second visit, "Check my replies": trusted summary or Sent-mail fallback, replies to +deletebot, sorting, follow-ups in the same thread, forwarding for people who share.
- `js/service.js`: the site's only call to our service (summary and check-ins). Sends the Google sign-in token and five fields per request.
- `service/`: Cloudflare Worker (not deployed). `src/service.js` logic, `src/jwt.js` checks Google's sign-in token, `src/ses.js` sends with Amazon SES, `src/store.js` D1, `schema.sql`, `wrangler.toml` (placeholders), `review-mailbox/cleanup.gs` the 7-day clean-up for the review mailbox.
- `js/demo.js`: made-up companies and a pretend inbox, used only with `?demo`.
- `data/companies.json`: 1,999 companies, 1,261 with a privacy email the app sends to, 146 with a request form only, and 229 with an address held back (`uncheckedEmail`). See below.
- `data/templates.json`: every word of every email (first request, follow-ups F1 to F9, the wording for each kind of company and for single companies). Change wording there, not in the code. Its `about` block explains the fields.
- `privacy.html`, `terms.html`: drafts for legal review.
- `data/logos.json`: the logos of the first 305 companies as 72px WebP, in one file loaded at the start. `data/logos-more.json`: the rest, at 56px, loaded whole and only when one of them is about to be shown. Both built by `tools/logos.js` from `logos/` (the source files, not served). `tools/fetch-logos.js` finds a logo for a company that has none: the company's own site first, then Google's favicon service (marked `thirdParty`); what it found is in `research/logos-fetched.json`.
- `data/strip-logos.json`: the logos in the moving strip on the start page, with clear backgrounds and light versions for the dark strip. Built by `tools/strip-logos.js` from `logos/strip/` (sources listed in `logos/strip/SOURCES.md`). A company with no file there is left out of the strip.

## Tests

    node --test tests/*.test.js        # 72 unit tests
    cd service && npm test             # 11 service tests (no install needed)
    # browser checks (needs playwright-core and a Chromium; edit EXE path in the file):
    node tests/browser/e2e.js          # BASE=http://localhost:8081/ to use another port
    node tests/browser/outlook-e2e.js  # Outlook with a pretend Graph, and the picker's webmail links

`tests/outlook.test.js` covers the Outlook client against a pretend Graph mailbox (search words, folders, paging, throttling, sending, no double sending), plus the picker's provider guess and compose links.

Demo: `?demo` for the first visit; press Check my replies in the demo for the second visit. `?demo=nosummary` shows the Sent-mail fallback.

## Company list

`privacyEmail` and `requestFormUrl` are only filled when we saw them on the company's own privacy page (`privacyPolicyUrl`, `checkedOn`). Endeavour's address was hidden by Cloudflare on the page; it was decoded from the page's own link. `domains` are sender domains for matching, not contacts, and weren't each verified.

Each company has a `segment` (the kind of company, filled from `type` by `tools/segments.js`) and sometimes a `template` (its own wording). `draft()` and `followUp()` in `js/lib.js` read the wording from `data/templates.json`: the company's template first, then its segment, then the standard email. Every email ends with "This request was sent with Stickybeak.", which can't be turned off, and `checkEmail()` must pass before anything is sent: 180 words at most, no ID, card or account numbers, dates of birth or passwords, no blanks, and that last line. The older `playbook` (read from each policy on 18 Dec 2026, `research/policies-2026-12-18.json`) is still in the file; only its `keepsByLaw` and `extraLines` are used now.

On 21 Dec 2026 the list was merged with the 300-company research on Flashdrive (`DeleteBot-research-300-2026-12-15.zip`, `research/final300`): 305 companies, 235 contactable. Companies already here kept their own entry and only gained a contact where they had none; 4 research entries whose only web address already belongs to another company here were left out (ubank, Lebara, YouTube Premium, felix); 9 marked "needs a manual check" had their contact left out; PDF forms were not used as request forms.

Later on 21 Dec 2026 it was merged again, by `tools/merge-list.js`, with the 2,010-company research (`research/final2000-companies-2026-12-21.json`, from Flashdrive): 1,999 companies. Companies already here kept their id, name, type, playbook, logo and place at the top; contacts come from the research. An address is only sent to when it is a checked privacy contact: 229 others are kept as `uncheckedEmail` with `uncheckedWhy` (the research could not check the company, the address had no source page, or it was an unsubscribe, complaints, sales or feedback address). What was changed, held or left out is in `research/final2000-companies-2026-12-21-merge-report.md`. To merge a newer list: `node tools/merge-list.js <file>`, then `node tools/segments.js`, `node tools/build-contacts.js research/contacts-2026-12-18.json` and `node tools/stamp.js`. The scan's quick first step covers the first 300 companies (`QUICK_COMPANIES` in `js/config.js`); the full scan finds the rest by sender domain.

A company with no email or form the app can use may still have a phone number, a postal address or a delete page from its own privacy policy (`otherContact`, `deletePageUrl`). `DB.otherRoute()` picks that out, and the review screen shows it under "Finish these yourself" with what to say or write (`other` in `data/templates.json`). Nothing is sent for these. `sensitive` (suggest Skip, and only ask to close the account with the tick) follows the segment for the companies that came with the bigger list: finance, health and gambling.

Earlier note: 20 companies are "found, but no contact yet", mostly because the site blocked our automated check or loaded by JavaScript only (Woolworths, BIG W, JB Hi-Fi, Officeworks, Qantas, Virgin, Jetstar, Optus, Flybuys and others). These need checking by hand in a browser. Search results suggest `privacy@woolworths.com.au`, but it isn't in the list because we couldn't see it on Woolworths' own page.

## Which address a request goes to

`DBFind.addressIssue(email)` says what's wrong with an address: `personal` (Gmail, Outlook, Bigpond), `platform` (job, booking, survey and mailing sites that send for other businesses), `machine` (no-reply, reply-tracking, bounce, random IDs, plus-tagged), `marketing` (mail subdomains such as `e.`, `email.`, `news.`), or `''` for fine.

- A business on the checked list always gets its listed privacy address.
- A business found in the inbox gets its best good address (`pickAddress`: privacy@, then role addresses, then the main web address), with up to 4 other good addresses at the same business copied in (`ccAddresses`). No copies in test mode.
- A job-site sender whose name is a business on the list ("Coles Careers") gets that business's listed address (`companyByName`).
- If only a weak address exists, the request still goes there (`fallbackAddress`; never personal, mailer-daemon, postmaster or bounce addresses) and the card says so. Job-site sends carry the business name on the To line.
- Personal mailboxes are never offered. A typed address is only checked for its format.
- Check my replies finds requests that went to a weak address. If the list now has that business's privacy address, it drafts a re-send there; if not, it says to check again later.
- After sending, the page watches for instant replies for `WATCH_MINUTES` and offers a re-send to the address they name (`readInstantReply`). Nothing is sent without a press.

`tools/needs-right-address.js <sends.json>` lists a run's weak sends and writes `research/needs-right-address.json` (not committed: it holds one person's own contacts). Each privacy address added to the lists for those businesses becomes a re-send on the next check.

## Logos

288 of the 1,999 companies have a logo (the research has logos for the first 300 only), from the DeleteBot research on Flashdrive (`DeleteBot-research-300-2026-12-15.zip`, `research/final300/logos`). Each company's `logo` in `companies.json` says where it came from (`source`, and `thirdParty` when it isn't the company's own site) and whether it needs a dark tile. The 10 without one show initials on a colour: AAMI, Amart, BCF, Catch, Dymocks, Event Cinemas, rebel, St.George, Supercheap Auto, Tripadvisor.

The page loads all logos in one file at the start, never one file per company: a request for `logos/kmart.png` would tell our server who the person deals with. To add or change one, put `<id>.png` or `<id>.svg` in `logos/`, set the company's `logo.file`, then:

    NODE_PATH=<folder with playwright-core> node tools/logos.js

## Security notes

- CSP allows only our files, `accounts.google.com/gsi`, `gmail.googleapis.com`, `oauth2.googleapis.com`, `graph.microsoft.com`, `login.microsoftonline.com`, `haveibeenpwned.com` and the service placeholder. When hosted, also send it as a header, with `frame-ancestors 'none'`.
- Inbox text only reaches the page through `textContent`. Header values pass through `cleanHeader()` (no line breaks) and the recipient must pass `isEmail()`.
- No double sending: each company is sent at most once per page. Only emails Gmail clearly refused (4xx) can be retried; network errors and 5xx are marked "Not sure it went" and never resent.
- The token is revoked after sending, on Stop, on Disconnect, on errors and on "Wipe this page". The page says "access is gone" only when Google confirms it. Outlook can't be revoked: the page drops the token, says it runs out on its own (within 90 minutes) and links to the Microsoft permissions pages.
- No double sending: requests, follow-ups and forwards each go through a send queue keyed by reference. One follow-up per company per visit.
- After revoking, the page asks Google's tokeninfo whether the old token still works, and only then says "We checked".
- The summary is trusted only if the topmost `Authentication-Results` header is Gmail's (`mx.google.com;`) with `dkim=pass` for our exact domain, and From is our domain. Companies come from our list; links and addresses in the summary are never used.
- Our service never gets the Gmail token or email content. It accepts only the five fields per request, checked against our company IDs, and sends only to the address in a verified Google sign-in token. Logging is off in `wrangler.toml` and the code has no logging.

## Service: what it keeps

- `checkins`: email, date sent, which check-ins went, random unsubscribe code. Deleted after the day-30 email, on unsubscribe, or at 37 days at the latest.
- `send_counts`: daily rate limit keyed by an HMAC of day + email, deleted the next day.
- Amazon SES keeps no message content unless event publishing or archiving is turned on. Leave them off. It does keep sending metrics.

## After editing JS or CSS

Run `node tools/stamp.js`. It adds a content fingerprint to each script and stylesheet link (`js/app.js?v=3f9a1c2b`) so browsers load the new file. `tests/data.test.js` fails if a link is out of date.

## Hosting (Cloudflare Workers, static files)

`wrangler.jsonc` deploys the site as a Worker with static assets only (no server code) and turns on the `workers.dev` address. `.assetsignore` keeps everything that isn't the website (tests, `service/`, `tools/`, notes, local secrets) from being served. `_headers` adds security headers. Pushing to `main` redeploys. Add the live address to the Google OAuth client's Authorised JavaScript origins, and `<live address>/ms-done.html` to the Microsoft app's redirect URIs.
