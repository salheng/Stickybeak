# Google verification pack for Stickybeak

Everything to paste into Google's OAuth verification form, and the script for the video.
Written 21 December 2026. Not served by the site (listed in `.assetsignore`).

Google's rules change. Before submitting, read the current pages for "OAuth app verification",
"Restricted scope verification" and "Google API Services User Data Policy", and check each scope's
tier on the consent screen's Data access page. The tiers below are from memory.

## 1. Before you submit

- [ ] Verify `trystickybeak.com` in Google Search Console, with the same Google account that owns the Cloud project
- [ ] Consent screen (Google Auth Platform, Branding):
  - App name: `Stickybeak`
  - User support email: a monitored address
  - App logo: `brand/stickybeak-mark.png` on a square canvas, 120 x 120 px
  - Application home page: `https://trystickybeak.com`
  - Privacy policy: `https://trystickybeak.com/privacy`
  - Terms of service: `https://trystickybeak.com/terms`
  - Authorised domain: `trystickybeak.com`
  - Developer contact email: a monitored address
- [ ] Privacy policy has no placeholders left, and no "Draft" banner (see section 5)
- [ ] The home page links to the privacy policy (it does, in the footer)
- [ ] Publishing status set to "In production", then "Prepare for verification"

## 2. Scopes to request

| Scope | Tier (confirmed on the Data access page, 21 Dec 2026) | Asked when |
|---|---|---|
| `https://www.googleapis.com/auth/gmail.readonly` | Restricted | The person presses Connect |
| `https://www.googleapis.com/auth/gmail.send` | Sensitive | The person presses Send |
| `https://www.googleapis.com/auth/gmail.labels` | Non-sensitive | The person presses Send |
| `https://www.googleapis.com/auth/gmail.settings.basic` | Restricted | The person presses Send |

Remove any scope from the consent screen that isn't in this table. `gmail.metadata` is only used
by limited mode (`LIMITED_MODE: true`), which is off; leave it out unless that mode ships.

## 3. What the app does (paste into "How will the scopes be used?" as the opening)

Stickybeak is a free website that helps a person find which companies hold their personal
information and ask those companies to delete it. The person signs in with Google, the page
finds companies they have accounts with by looking at their own mailbox, the person reviews
and edits each request, and the page sends the requests from the person's own Gmail address.

The app runs entirely in the person's browser. It has no account system and no server that
receives Gmail data. The access token is held in page memory only, never stored, and is
revoked by the page when the person finishes, presses Stop, or presses Disconnect. Nothing
read from Gmail is saved to disk, sent to us, shared with anyone, or used to train AI.

## 4. Justification for each scope

### gmail.readonly

Used to find which companies the person has dealt with. The page searches the person's
mailbox for mail from each company on our list (a Gmail search per company) and reads the
sender, recipient, subject and date. For companies it can contact, it opens up to two
emails to find a membership number, so the deletion request can identify the account.
For businesses outside the list, it also reads the file names of attachments the person
sent, to show what documents that business may hold. On a later visit it finds the replies
to the person's requests.

Why a narrower scope is not enough: `gmail.metadata` cannot run searches (the `q` parameter
is not allowed), so the page could not look up one company at a time and would have to list
the whole mailbox. It also cannot read message bodies, which is how membership numbers and
company replies are read. All processing happens in the browser; no message content leaves it.

### gmail.send

Used to send the deletion requests the person has reviewed, from the person's own address,
one at a time, only after they press Send. Sending from their own address is what lets the
company match the request to the account and reply to the person directly. The app never
sends anything the person has not been shown, and sends at most 25 emails in one run.

Why a narrower scope is not enough: `gmail.send` is the narrowest scope that can send mail.
The app does not request `gmail.compose` or `gmail.modify`.

### gmail.labels

Used once, when the person presses Send, to create a label called "Stickybeak" so that
companies' replies are grouped in one place. The app creates this one label and does not
read, rename or delete any other label.

### gmail.settings.basic

Used once, when the person presses Send, to create Gmail filters that apply the label above
to replies and keep them out of the inbox: one filter for mail sent to the person's
`+stickybeak` address (the Reply-To on each request), and one for mail whose subject contains
the reference of a request the person sent. The app only creates these filters. It does not
read or change any other setting, and tells the person how to remove the filters.

Why a narrower scope is not enough: creating a filter requires `gmail.settings.basic`. Without
it, replies to dozens of requests land in the person's inbox with nothing grouping them.

## 5. Limited Use statement

Already in the privacy policy, under "If you connect Gmail":

> Stickybeak's use of information received from Google APIs will adhere to the Google API
> Services User Data Policy, including the Limited Use requirements.

Google expects this exact sentence, visible on the policy page.

## 6. Security assessment

Apps with restricted scopes normally need a yearly third-party security assessment (CASA).
Google's rules have allowed an exception where restricted-scope data is only handled on the
person's own device and never sent to the developer's servers, which is how Stickybeak works.
Confirm the current rule, and say this plainly in the submission:

> Gmail data is accessed and processed only in the user's browser. It is not transmitted to,
> stored on, or accessible from any server we operate.

That stops being true for the summary email if `SERVICE_URL` is switched on (company names
pass through our service), so decide that before submitting.

## 7. Video script (about 3 minutes, unlisted on YouTube, English)

Google wants to see the consent screen, the client ID, and each scope in use. Record in a normal
(not private) browser window, with the address bar visible throughout.

1. **Home page (10 s).** Open `https://trystickybeak.com`. Say: "Stickybeak finds companies that
   hold your personal information and helps you ask them to delete it."
2. **Connect (20 s).** Press Connect. On Google's screen, pause so the app name "Stickybeak" and
   the address bar are readable: the `client_id=` in the URL must be visible. Show the
   `gmail.readonly` permission and accept.
3. **Scan (30 s).** Show the scan running and the list of companies appearing. Say: "This uses
   gmail.readonly to search the mailbox for each company and read sender, subject and date. It
   happens in this browser tab. Nothing is sent to our servers."
4. **Review (30 s).** Open one company, press "Read the email", show the request and the
   membership number it found. Say: "The membership number was read from one of the user's own
   emails, which is why read access is needed."
5. **Send (40 s).** Press Send. On Google's second screen, show the three permissions
   (`gmail.send`, `gmail.labels`, `gmail.settings.basic`) and accept. Show the emails sending.
   Say: "gmail.send sends each request the user reviewed, from their own address."
6. **Folder (30 s).** Switch to Gmail. Show the sent request, the "Stickybeak" label, and
   Settings, Filters and blocked addresses with the two filters. Say: "gmail.labels made this
   label and gmail.settings.basic made these filters, so replies are grouped."
7. **Disconnect (20 s).** Back on the site, show "Gmail access removed". Open
   `myaccount.google.com/permissions` and show Stickybeak is no longer listed.

Use a test Gmail account with made-up mail. Send to your own addresses, not real companies:
set `TEST_RECIPIENT: 'self'` on a test deploy for the recording.

## 8. Things reviewers commonly send back

- The consent screen asks for a scope the video doesn't show in use
- The privacy policy doesn't say how Google user data is used, stored and shared
- The home page or privacy policy is on a domain that isn't verified
- The app name on the consent screen differs from the name on the site

## 9. What was submitted (21 December 2026)

App published to production and submitted for verification. Category for restricted scopes: Email productivity.
Video: https://youtu.be/0isfNsZUjmw. The form allows 1,000 characters per box, so these shorter texts were used.

### Sensitive scopes (gmail.send)

```text
Stickybeak helps a person ask companies to delete their personal data. After the user reviews and edits each request on screen and presses Send, gmail.send sends those requests from the user's own Gmail address, one at a time. Sending from the user's own address is what lets the company match the request to the account and reply to the user directly. Nothing is sent that the user has not been shown, and at most 25 emails are sent in one run. The access token is held in page memory only and is revoked when the user finishes. Sending happens in the user's browser; no email content passes through our servers.

Why a narrower scope is not enough: gmail.send is the narrowest scope that can send mail. We do not request gmail.compose, gmail.modify or full mail access.
```

### Restricted scopes (gmail.readonly, gmail.settings.basic)

```text
All processing happens in the user's browser. No Gmail data is sent to, stored on or accessible from our servers, and the token is revoked when the user finishes.

gmail.readonly: finds which companies hold the user's data. We run a Gmail search per company and read sender, subject and date. For companies we can contact, we open up to two emails to find a membership number for the deletion request. On a later visit we read the companies' replies. gmail.metadata is not enough: it cannot run searches (no q parameter) and cannot read message bodies, where membership numbers and replies are.

gmail.settings.basic: used once, when the user presses Send, to create filters that label companies' replies and keep them out of the inbox (by reply address and by request reference in the subject). We only create these filters and never read or change other settings. No narrower scope can create a filter; without it, replies to many requests land unsorted in the inbox.
```

Both acknowledgements were ticked, including the one about the CASA security assessment. The additional
info box argued that Gmail data is only processed in the user's browser.

## 10. Google's first review and the resubmission (27 to 28 December 2026)

Google replied on 27 December with three items:

1. The privacy policy had no data protection mechanisms for sensitive data.
2. They suggested `gmail.readonly` alone, and asked for "Confirming narrower scopes" or "Unable to use narrower scopes" with a justification.
3. A scope discrepancy: they saw only `gmail.readonly` requested by the app, against three scopes in the console.

What was done:

- Privacy policy: added "How we protect your information", plus a paragraph saying Gmail data isn't sold, shared or transferred, or used to train AI. Deployed 27 December.
- Scopes: no code or console change. The code requests four scopes on two consent screens (`gmail.readonly` at Connect; `gmail.send`, `gmail.labels` and `gmail.settings.basic` at Send), and the Data access page lists the same four. The reviewer saw one scope because the first video never reached the second consent screen: the only company selected took requests by web form, so the box said "Send 0 emails" and send permission was never asked for.
- New video: https://youtu.be/i8LAaOY6THk (replaces https://youtu.be/0isfNsZUjmw). First consent 0:08, client ID 1:00, second consent 1:28, request sent 1:40, Stickybeak label 1:44, access revoked 2:00.
- Resubmitted in Cloud Console on 28 December, and replied to Google's email with "Unable to use narrower scopes", the incremental authorization explanation and the timestamps above.

Known gaps in the new video, in case Google comes back:

- It does not show Settings, Filters and blocked addresses, so `gmail.settings.basic` isn't shown in use. A short clip of that page answers it.
- The second consent screen appears over an unrelated search tab, and the first account chooser lists other Google accounts.

For any future recording: pick a company that takes requests by email before pressing Send, stay on the Stickybeak tab during sign-in, use a browser profile with one Google account, and show the Filters page.

## 11. Google's second review: gmail.send not observed (1 January 2027)

Google replied that `gmail.send` "could not be verified as working, as no sent emails were observed in
our source Gmail account", and asked for the scope to be removed.

Cause: the app only sent to companies found in the signed-in mailbox that take requests by email. A
near-empty reviewer mailbox ends on "Send 0 emails" (or finds nothing), so the second consent screen
never appears and nothing is sent. Same failure as the first video (section 10).

What was done:

- Code (commit b279a08, live 1 January): in Gmail mode the review screen has an "Add it from our list"
  box, open by default when nothing found can be emailed, and the scan-finished button stays visible
  ("Pick companies yourself") when nothing is found. Picked companies send through Gmail like scanned ones.
- Live test, 1 January, with a fresh test Gmail account (stickybeak.review.test): scan found Netflix and
  Google; one request sent to privacy@netflix.com, present in Sent with Netflix's automatic
  acknowledgement; "Stickybeak" label created; three filters created (the +stickybeak address and one per
  request reference).
- The scope was not removed. The reply to Google explains the cause and gives steps that work on any mailbox.

Reply sent to Google:

```text
Hello,

Thank you for testing Stickybeak (project 407528760650, deletebot-517707).

We have not removed https://www.googleapis.com/auth/gmail.send. Sending the user's reviewed requests
from their own Gmail address is the app's core feature, and we have found and fixed the reason no sent
email was observed in your test.

What happened: Stickybeak only sent requests to companies it found in the signed-in mailbox that accept
privacy requests by email. In a mailbox with little or no company mail, the result was "Send 0 emails",
so the send permission was never requested and nothing was sent. The scope itself was working.

What we changed (live now at https://trystickybeak.com): users can pick any company from our list and
send the request from Gmail, whatever the mailbox contains.

To verify gmail.send with any Gmail account:
1. Open https://trystickybeak.com, press "Connect your email", choose Gmail and grant gmail.readonly.
   Google's consent screen opens in a pop-up window, so pop-ups must be allowed for the site.
2. When the scan finishes, press the yellow button to open the list ("See my list" or "Pick companies
   yourself").
3. Open "Add it from our list", search for a company marked "Email" (for example Netflix) and press Add.
4. Type a name under "Sign the emails as". This is required.
5. Press "Review and send", then "Send 1 email".
6. On the second consent screen (also a pop-up), leave gmail.send, gmail.labels and
   gmail.settings.basic ticked and continue.
7. The page shows "1 email sent". In Gmail, the request is in the Sent folder and carries the
   "Stickybeak" label. The filters created with gmail.settings.basic are under Settings > Filters and
   blocked addresses.

Please note that this sends a real privacy request to the chosen company's privacy address.

We ran these steps on the live site on 1 January 2027 with a new Gmail account and confirmed the sent
request, the label and the filters. We can provide that test account if it helps: [address / password].

We have resubmitted for verification in the Cloud Console with the same four scopes.

Regards,
[name]
```

Still open: the video (https://youtu.be/i8LAaOY6THk) predates this change and does not show the pick
step or the Filters page. Re-record on the test account if Google asks again.
