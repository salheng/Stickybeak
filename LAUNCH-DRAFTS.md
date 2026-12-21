# Launch drafts for Stickybeak

Drafts of the things only you can settle before opening to the public. Written 21 December 2026.
Not served by the site (listed in `.assetsignore`). The Google submission is in `GOOGLE-VERIFICATION.md`.

## 1. Contact address for the privacy policy

The policy's "Questions" section is still a placeholder, and Google's reviewers read that page.

**Suggested address:** `privacy@trystickybeak.com`, forwarded to an inbox you read. I haven't
put it in the policy, because the address has to exist first.

To create it without a mailbox (Cloudflare Email Routing, free; menu names from memory):
1. Cloudflare dashboard, `trystickybeak.com`, **Email**, **Email Routing**, **Get started**.
2. Add the custom address `privacy` and the inbox it forwards to. Confirm the email Cloudflare sends to that inbox.
3. Let Cloudflare add its MX and TXT records when it offers to.
4. Send a test email to `privacy@trystickybeak.com` and check it arrives.

Forwarding only receives. To reply from that address you need a mailbox or "Send mail as" set up.

**Draft text for the "Questions" section:**

> Questions about this policy, or about anything Stickybeak did with your email? Write to
> privacy@trystickybeak.com. We aim to reply within 5 business days.
>
> Stickybeak is made by SyncPay Pty Ltd [confirm the legal entity name and ABN].
>
> If you're not happy with our answer, you can contact the Office of the Australian
> Information Commissioner at oaic.gov.au.

The same address can go on Google's consent screen as the support and developer contact.

## 2. What the web host sees

Now in the policy, with no retention figure:

> This site is hosted on Cloudflare. Like any website host, it can see basic request details
> such as your IP address and browser type. Cloudflare handles these under its own privacy policy.

**Stronger sentence you can add once you've checked two settings:**

> We haven't switched on visitor analytics or request logging for this site, so all we see
> is overall totals, such as how many visits the site had.

Check before adding it:
- [ ] Cloudflare dashboard, the `deletebot` Worker, **Settings**, **Observability**: Workers Logs is off
- [ ] `trystickybeak.com`, **Analytics & Logs**, **Web Analytics**: not enabled for this site

## 3. Brief for the legal read

Send this section and the three sample emails below. The banner "Draft for legal review. Not yet
approved for launch." stays on the privacy policy and terms until this is done.

**What Stickybeak is.** A free website for people in Australia. A person signs in with their own
Gmail; the site finds companies that hold their details, drafts a request to each, and after the
person reviews and edits them, sends them from the person's own address. Stickybeak is not a party
to the request, holds no account for the person, and its servers never receive their email.

**What we'd like checked.**

1. *The request emails (samples A and B).* Is anything in them inaccurate or likely to mislead a
   company about the person's rights? In particular:
   - "delete everything you aren't legally required to keep"
   - the line asking them to stop sharing information with third parties for marketing
   - "please send a code or link to this email address rather than asking for ID documents"
   - the per-company lines saying what the company may keep by law (example in sample A)
2. *The request to a business outside our list (sample C).* These go to small agents, employers
   and recruiters, many of them outside the Privacy Act. Is the wording fair to send to a business
   that has no legal duty to act? Is "please ask them to delete my details too" (their service
   providers) reasonable?
3. *What the site says about the law (terms, "What it can't do").* "Australia has no general right
   to have your data deleted. Companies covered by the Privacy Act must destroy or de-identify
   personal information they no longer need, unless a law requires them to keep it." Accurate and
   current, including after the recent Privacy Act amendments?
4. *Liability wording in the terms.* Currently a placeholder: "Stickybeak is free and provided as
   is." What should it say, given a request can close a person's account and can't be undone?
5. *Acting for the person.* The emails are sent by the person, from their address, after they
   review each one. Does anything in the flow make Stickybeak their agent, or a provider of legal
   services or advice?
6. *Our own Privacy Act position.* We keep nothing by default. If the summary email and check-in
   reminders are switched on later, we hold an email address, a date and an unsubscribe code for
   up to 30 days. Does the policy describe that adequately?
7. *Spam Act.* The requests are individual, non-commercial messages from the person to a company
   they dealt with. Any concern there, including the optional last line, "Sent by me, from my own email, using Stickybeak."?

**Files to read:** `https://trystickybeak.com/privacy` and `https://trystickybeak.com/terms`.

### Sample A: close the account and delete (a telco, with its "kept by law" line)

Subject: `Privacy request: please close my account and delete my personal information [DB-7K2Q9]`

```text
Hi Telstra privacy team,

Please close my account with Telstra and delete my personal information.

My details:
Name: Alex Nguyen
Email on the account: alex@example.com

Please delete everything you aren't legally required to keep, including my name, email address, phone number, addresses (including old ones), marketing profile, saved payment cards and past records.

I understand you may need to keep some customer details for 2 years after an account closes, under telecommunications law. Please keep only what the law requires.

Please also stop sending me marketing, and stop sharing my information with third parties for marketing.

If you need to confirm it's me, please send a code or link to this email address rather than asking for ID documents. If you need anything else from me, please ask for it all in one reply.

Once it's done, could you let me know what you deleted, what you kept and why, and when the rest will be deleted?

Thanks for your help,
Alex Nguyen
```

### Sample B: keep the account, delete the extras

```text
Hi Telstra privacy team,

I'd like to keep my account with Telstra open, but please delete any personal information you no longer need.

My details:
Name: Alex Nguyen
Email on the account: alex@example.com

That includes my addresses (including old ones), marketing profile, saved payment cards and any past records you aren't legally required to keep.

I understand you may need to keep some customer details for 2 years after an account closes, under telecommunications law. Please keep only what the law requires.

Please also stop sending me marketing, and stop sharing my information with third parties for marketing.

If you need to confirm it's me, please send a code or link to this email address rather than asking for ID documents. If you need anything else from me, please ask for it all in one reply.

Once it's done, could you let me know what you deleted, what you kept and why, and when the rest will be deleted?

Thanks for your help,
Alex Nguyen
```

### Sample C: a business outside our list (an old rental application)

```text
Hi Harbour Lets,

I contacted you around March 2019 about renting a property, using this email address, alex@example.com. As part of that, you may have received documents from me, such as copies of my ID and payslips.

Please delete all of my personal information, including copies of my ID and payslips. This includes copies in email inboxes, shared drives and any files saved on computers.

If you used another service to handle my details, such as an application, payroll or customer system, please ask them to delete my details too.

If you need to keep anything for a set time, please tell me what you’re keeping, why, and until when, and delete the rest.

If you have any questions, please ask them all in one reply. If this isn’t enough to find my details, please tell me what you need.

When it’s done, please confirm what you deleted.

Thanks,
Alex Nguyen
```
