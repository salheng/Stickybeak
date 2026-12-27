const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const DB = require('../js/lib.js');
const companies = require('../data/companies.json').companies;

const USER = { name: 'Alex Nguyen', email: 'alex@example.com' };
const KMART = companies.find(c => c.id === 'kmart');
const facts = info => DB.factsFor(KMART, Object.assign({ scanned: true }, info), USER);

/* ---------- stronger first email ---------- */

test('first email asks for everything in one reply', () => {
  const b = DB.draft(KMART, facts({}), 'strip', USER, {});
  assert.match(b, /If you need anything else, please ask in one reply\./);
  assert.doesNotMatch(b, /guarantee|everything you need/i);
});

test('playbook extra lines are added, cleaned of control characters', () => {
  const b = DB.draft(KMART, facts({}), 'strip', USER, { extraLines: ['Please include my OnePass account.\u0007'] });
  assert.match(b, /\n\nPlease include my OnePass account\.\n\nPlease treat this email as my request/);
});

/* ---------- references ---------- */

test('references look like DB-XXXXX, use unambiguous characters and are found in subjects', () => {
  const seen = new Set();
  for (let i = 0; i < 2000; i++) {
    const r = DB.makeRef(n => crypto.randomBytes(n));
    assert.match(r, /^DB-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{5}$/);
    seen.add(r);
  }
  assert.ok(seen.size > 1990, 'mostly unique');
  const subj = DB.subjectFor('strip', false, 'DB-7K2Q9');
  assert.ok(subj.endsWith(' [DB-7K2Q9]'));
  assert.equal(DB.refIn('Re: ' + subj), 'DB-7K2Q9');
  assert.equal(DB.refIn('Re: hello DB-0O1IL'), '');
});

/* ---------- reply address ---------- */

test('plus address is built from the normal address, including ones that already have a plus', () => {
  assert.equal(DB.plusAddress('alex@gmail.com'), 'alex+stickybeak@gmail.com');
  assert.equal(DB.plusAddress('Alex.N@Gmail.com'), 'alex.n+stickybeak@gmail.com');
  assert.equal(DB.plusAddress('alex+shop@gmail.com'), 'alex+stickybeak@gmail.com');
  assert.equal(DB.plusAddress('alex@gmail.com\r\nBcc: x@y.com'), '');
  assert.equal(DB.plusAddress('+x@gmail.com'), '');
});

test('Reply-To has the plus address, and our review address only when sharing is on', () => {
  assert.deepEqual(DB.replyToList('alex@gmail.com', ''), ['alex+stickybeak@gmail.com']);
  assert.deepEqual(DB.replyToList('alex@gmail.com', 'replies@review.example'), ['alex+stickybeak@gmail.com', 'replies@review.example']);
  const off = DB.buildMime('privacy@kmart.com.au', 's', 'b', { replyTo: DB.replyToList('alex@gmail.com', '') });
  assert.match(off, /^Reply-To: alex\+stickybeak@gmail\.com\r$/m);
  assert.doesNotMatch(off, /review/);
  const on = DB.buildMime('privacy@kmart.com.au', 's', 'b', { replyTo: DB.replyToList('alex@gmail.com', 'replies@review.example') });
  assert.match(on, /^Reply-To: alex\+stickybeak@gmail\.com, replies@review\.example\r$/m);
});

test('threading headers are added only when they are valid Message-IDs', () => {
  const m = DB.buildMime('privacy@kmart.com.au', 'Re: s', 'b', { inReplyTo: '<abc@mail.kmart.com.au>', references: '<a@x.com> <abc@mail.kmart.com.au>' });
  assert.match(m, /^In-Reply-To: <abc@mail\.kmart\.com\.au>\r$/m);
  assert.match(m, /^References: <a@x\.com> <abc@mail\.kmart\.com\.au>\r$/m);
  const bad = DB.buildMime('privacy@kmart.com.au', 's', 'b', { inReplyTo: '<x@y>\r\nBcc: e@v.com' });
  assert.doesNotMatch(bad, /In-Reply-To|Bcc/);
  assert.equal(DB.reSubject('Privacy request [DB-7K2Q9]'), 'Re: Privacy request [DB-7K2Q9]');
  assert.equal(DB.reSubject('RE: x'), 'RE: x');
});

/* ---------- do these 5 first ---------- */

test('top five favours ID checks, saved cards, orders and old accounts, and skips banks', () => {
  const rows = [
    { id: 'a', choice: 'strip', group: 'active', info: {}, count: 300 },
    { id: 'b', choice: 'delete', group: 'old', info: { savedCard: true, orders: 10 }, count: 20 },
    { id: 'c', choice: 'strip', group: 'active', info: { idChecks: 1 }, count: 5 },
    { id: 'bank', choice: 'skip', group: 'safe', company: { sensitive: true }, info: { idChecks: 3 }, count: 900 },
    { id: 'd', choice: 'delete', group: 'guest', info: { orders: 1 }, count: 2 },
    { id: 'e', choice: 'strip', group: 'active', info: { member: 'X1' }, count: 50 },
    { id: 'f', choice: 'strip', group: 'active', info: {}, count: 1 }
  ];
  const t = DB.topFive(rows);
  assert.equal(t.length, 5);
  assert.deepEqual(t.slice(0, 2).map(x => x.id), ['c', 'b'], 'proof of ID first, then finished ones');
  assert.ok(!t.some(x => x.id === 'bank'));
  assert.ok(t[1].why.includes('saved card'));
});

test('top five: documents sent beat everything, then group, then oldest first', () => {
  const D = Date.parse('2016-01-01');
  const rows = [
    { id: 'new-delete', choice: 'delete', info: {}, first: D + 9e11 },
    { id: 'old-delete', choice: 'delete', info: {}, first: D },
    { id: 'strip-proof', choice: 'strip', info: {}, docs: [{ label: 'Payslips', found: true }], first: D + 5e11 },
    { id: 'notsure', choice: null, info: {}, docs: [{ label: 'ID copies', found: true }] },
    { id: 'maybe', choice: 'delete', info: {}, docs: [{ label: 'ID copies', found: false }], first: D + 1e11 }
  ];
  assert.deepEqual(DB.topFive(rows).map(x => x.id), ['strip-proof', 'old-delete', 'maybe', 'new-delete']);
  assert.ok(DB.topFive(rows)[0].why[0] === 'you sent payslips');
});

test('subjects and follow-ups for businesses not on our list', () => {
  assert.equal(DB.subjectFor('delete', false, 'DB-7K2Q9', true), 'Privacy request: please delete my personal information [DB-7K2Q9]');
  assert.deepEqual(DB.choiceFromSubject('Privacy request: please delete my personal information [DB-7K2Q9]'), { choice: 'delete', guest: false });
  const f = DB.followUp('chase', { name: 'Harbourside Realty' }, { name: 'Alex', email: 'alex@example.com' }, { ref: 'DB-7K2Q9', date: '2026-12-01' }, { noAccount: true });
  assert.ok(f.startsWith('Hi Harbourside Realty,\n') && f.includes('the email address I used with you, alex@example.com,'));
  for (const k of ['id', 'form', 'self', 'info', 'refused', 'chase', 'promised', 'confirm']) for (const law of [true, false]) {
    const t = DB.followUp(k, { name: 'Harbourside Realty', synthetic: true, region: 'AU' }, USER, { ref: 'DB-7K2Q9', date: '2026-12-01' }, { noAccount: true, law });
    assert.doesNotMatch(t, /Privacy Principle|OAIC|Information Commissioner/, k + ': no law or regulator named to a business that is not on our list');
  }
});

/* ---------- summary ---------- */

const ITEMS = [
  { ref: 'DB-7K2Q9', companyId: 'kmart', ask: 'strip', date: '2026-12-14', status: 'sent' },
  { ref: 'DB-ABCDE', companyId: 'coles', ask: 'delete', date: '2026-12-14', status: 'failed' }
];

test('summary round-trips and only uses names from our list', () => {
  const s = DB.formatSummary(ITEMS.concat([{ ref: 'DB-ZZZZZ', companyId: 'not-on-list', ask: 'strip', date: '2026-12-14', status: 'sent' }]), companies);
  assert.equal(s.subject, 'You asked these companies to delete your data');
  assert.equal(s.count, 2);
  assert.match(s.text, /Kmart\n  Asked: Strip it back\n  Date: 2026-12-14\n  Reference: DB-7K2Q9\n  Status: Sent/);
  assert.doesNotMatch(s.text, /not-on-list|@/);
  assert.deepEqual(DB.parseSummary(s.text, companies), ITEMS);
});

test('summary parser ignores unknown companies, odd lines and duplicates', () => {
  const t = '--- Stickybeak list v1 ---\nDB-7K2Q9 kmart strip 2026-12-14 sent\nDB-7K2Q9 kmart strip 2026-12-14 sent\nDB-QQQQQ evil-co strip 2026-12-14 sent\n<a href=x>DB-RRRRR</a>\nDB-SSSSS coles delete 2026-12-14 sent https://evil.example\n--- end ---';
  assert.deepEqual(DB.parseSummary(t, companies).map(x => x.ref), ['DB-7K2Q9']);
  assert.equal(DB.parseSummary('no block here', companies), null);
});

const H = (auth, from) => [
  ...(auth ? [{ name: 'Authentication-Results', value: auth }] : []),
  { name: 'From', value: from || 'Stickybeak <summary@stickybeak.example>' }
];

test('summary is trusted only with Gmail DKIM pass for our exact domain', () => {
  const D = 'stickybeak.example';
  assert.equal(DB.trustedSummary(H('mx.google.com; dkim=pass header.i=@stickybeak.example header.s=s1 header.b=abc; spf=pass'), D), true);
  assert.equal(DB.trustedSummary(H('mx.google.com; dkim=pass header.d=stickybeak.example'), D), true);
  assert.equal(DB.trustedSummary(H('mx.google.com; dkim=fail header.i=@stickybeak.example'), D), false, 'dkim fail');
  assert.equal(DB.trustedSummary(H('mx.google.com; dkim=pass header.i=@evil.example'), D), false, 'other domain signed');
  assert.equal(DB.trustedSummary(H('mx.google.com; dkim=pass header.i=@stickybeak.example.evil.com'), D), false, 'lookalike');
  assert.equal(DB.trustedSummary(H('mx.google.com; dkim=pass header.i=@mail.stickybeak.example'), D), false, 'subdomain is not exact');
  assert.equal(DB.trustedSummary(H('evil.example; dkim=pass header.i=@stickybeak.example'), D), false, 'not added by Gmail');
  assert.equal(DB.trustedSummary(H('mx.google.com; dkim=pass header.i=@stickybeak.example', 'Stickybeak <summary@evil.example>'), D), false, 'from another domain');
  assert.equal(DB.trustedSummary(H(null), D), false, 'no results');
  // A faked header lower down is ignored: only Gmail's own, at the top, counts.
  const faked = [{ name: 'Authentication-Results', value: 'mx.google.com; dkim=fail header.i=@stickybeak.example' },
    { name: 'Authentication-Results', value: 'mx.google.com; dkim=pass header.i=@stickybeak.example' },
    { name: 'From', value: 'summary@stickybeak.example' }];
  assert.equal(DB.trustedSummary(faked, D), false);
});

/* ---------- sorting replies ---------- */

const R = (text, extra) => DB.classifyReply(Object.assign({ subject: 'Re: Privacy request [DB-7K2Q9]', text, headers: [] }, extra));

test('clear replies are sorted', () => {
  assert.equal(R('Hi Alex, we have deleted your personal information as requested.').status, 'deleted');
  assert.equal(R('Your account has been closed and your data has been erased.').status, 'deleted');
  assert.deepEqual(R('To proceed, please verify your identity by sending a copy of your driver\'s licence.'), { status: 'needs', need: 'id', why: 'asks for something' });
  assert.equal(R('Please submit your request through our privacy portal.').need, 'form');
  assert.equal(R('We were unable to locate an account. Please provide your phone number.').need, 'info');
  assert.equal(R('We are required to retain your transaction records for 7 years.').status, 'refused');
  assert.equal(R('Thank you for contacting us. We have received your request and will respond within 30 days.').status, 'received');
  assert.equal(R('hello', { headers: [{ name: 'Auto-Submitted', value: 'auto-replied' }] }).status, 'received');
});

test('unclear or mixed replies are never sorted as deleted', () => {
  assert.equal(R('Thanks Alex, leave it with us.').status, 'unsure');
  assert.equal(R('We have deleted your account, but we are unable to delete your order history.').status, 'unsure');
  assert.equal(R('We do not hold any account for you, and we are unable to delete records held by our partners.').status, 'unsure');
  assert.equal(R('Your data has been deleted once you verify your identity.').status, 'unsure');
});

test('our own quoted request does not count', () => {
  const t = 'Leave it with us.\n\nOn 14 Dec 2026, Alex wrote:\n> Please confirm what you deleted, what you kept';
  assert.equal(R(t).status, 'unsure');
  const t2 = 'We have deleted your data.\n\n> please tell me what you need';
  assert.equal(R(t2).status, 'deleted');
});

/* ---------- follow-ups ---------- */

test('follow-ups never include ID and use the request reference', () => {
  const req = { ref: 'DB-7K2Q9', date: '2026-12-01' };
  const id = DB.followUp('id', KMART, USER, req, { member: 'KM1' });
  assert.match(id, /DB-7K2Q9/);
  assert.match(id, /rather not send copies of ID documents, because you'd then hold more of my personal information, not less/);
  assert.match(id, /Could you confirm it's me another way\? For example, send a code to this address/);
  assert.doesNotMatch(id, /\b\d{13,19}\b|attached/i);
  assert.match(DB.followUp('chase', KMART, USER, req), /I emailed you on 1 December 2026/);
  assert.equal(DB.daysSince('2026-12-01', Date.parse('2026-12-08T10:00:00Z')), 7);
});

/* ---------- outcomes seen in the first real run (18 to 21 Dec 2026) ---------- */

test('automatic replies that mean nobody will act: left, unmonitored, wrong team', () => {
  let r = R('Thank you for your email. I no longer work at Acme. Please contact hr@acme.example for assistance.', { subject: 'Automatic reply: Privacy request [DB-7K2Q9]' });
  assert.deepEqual([r.status, r.kind, r.addresses], ['moved', 'left', ['hr@acme.example']]);
  r = R('This mailbox is not monitored. Please visit https://acme.example/help/privacy to get in touch.', { headers: [{ name: 'Auto-Submitted', value: 'auto-replied' }] });
  assert.deepEqual([r.status, r.kind, r.links], ['moved', 'unmonitored', ['https://acme.example/help/privacy']]);
  r = R('Hi Alex, this is the careers inbox, so we are not the right team for this. Please send your request to privacy@acme.example.');
  assert.deepEqual([r.status, r.kind], ['moved', 'wrong']);
  assert.equal(R('I am out of office until 5 January and will reply on my return.').status, 'received', 'away is not gone');
  assert.equal(R('This mailbox is not monitored. Your account has been deleted.').status, 'deleted', 'a real answer wins');
});

test('they hold nothing, they promised, they deleted but kept what the law requires', () => {
  assert.equal(R('We have searched our records and we do not hold any personal information about you.').status, 'nothing');
  assert.equal(R('We could not find an account. There is no record of you in our systems.').status, 'nothing');
  assert.equal(R('We could not find an account under that email. Please provide the phone number you used.').status, 'needs', 'asking is not nothing');
  assert.equal(R('Thanks Alex. Your account will be deleted within 30 days.').status, 'promised');
  assert.equal(R('Your request has been submitted for deletion and will be actioned shortly.').status, 'promised');
  const kept = R('We have deleted your account. We are required to retain your transaction records for 7 years.');
  assert.deepEqual([kept.status, kept.kept], ['deleted', true]);
  assert.equal(R('Your account has been closed. Please let us know... could you please complete our survey?').status, 'deleted', 'a polite closing line is not a request');
});

test('what they need: a yes, self-service, a form, details', () => {
  assert.equal(R('Deleting your account is permanent. Please reply to confirm that you would like us to proceed.').need, 'confirm');
  assert.equal(R('You can delete your account at any time in the app under Account Settings.').need, 'self');
  assert.equal(R('We cannot delete your account until you verify your identity.').need, 'id', 'a refusal that only needs something is a need');
  const r = R('To locate your account, please provide your date of birth and mobile number, and your membership number if you have one.');
  assert.deepEqual([r.need, r.asked], ['info', ['Date of birth', 'Phone number', 'Account or member number']]);
  const auto = R('This is an automated response. We need up to 30 days to respond. Your ticket number is 483920.', { headers: [{ name: 'Auto-Submitted', value: 'auto-replied' }] });
  assert.deepEqual([auto.status, auto.ticket], ['received', '483920'], 'a ticket is still waiting, and its number is kept');
});

test('refusals: legal retention is told apart from a plain no', () => {
  const law = R('As a licensed wagering operator we are required to retain customer records for 7 years under anti-money laundering laws, so we cannot delete your account.');
  assert.deepEqual([law.status, law.law], ['refused', true]);
  const no = R('Unfortunately we are unable to delete your information.');
  assert.deepEqual([no.status, no.law], ['refused', false]);
});

test('each kind of reply gets its follow-up from EMAILS.md', () => {
  const req = { ref: 'DB-7K2Q9', date: '2026-12-01' };
  const ids = [['id', {}, 'F1'], ['form', {}, 'F2a'], ['self', {}, 'F2b'], ['info', {}, 'F3'], ['refused', { law: true }, 'F4'], ['refused', {}, 'F5'],
    ['chase', { auto: true }, 'F6'], ['resend', {}, 'F7'], ['chase', {}, 'F8'], ['promised', {}, 'F9'], ['confirm', {}, 'confirm']];
  for (const [kind, opts, id] of ids) assert.equal(DB.followUpId(kind, opts), id);
  const yes = DB.followUp('confirm', KMART, USER, req);
  assert.match(yes, /Yes, I confirm\./); assert.match(yes, /close my account and delete my personal information/); assert.match(yes, /don't need to check with me again/);
  assert.match(DB.followUp('confirm', KMART, USER, req, { ask: 'strip' }), /I want to keep my account open/);
  assert.match(DB.followUp('form', KMART, USER, req), /My first email has everything your form asks for[\s\S]*treat 1 December 2026 as the date of my request\./);
  assert.match(DB.followUp('self', KMART, USER, req), /I've now deleted my account in your settings\. Please confirm in writing that this also deletes the personal information held outside the account, such as identity check records and support history\./);
  const info = DB.followUp('info', KMART, USER, req, { asked: ['Date of birth', 'Phone number'], member: 'KM1' });
  assert.match(info, /The email address I used with you is alex@example\.com\. My member number is KM1\.\n\nIf you still can't find my details, please tell me exactly what else you need\. If you hold nothing about me, please confirm that in writing\./);
  assert.doesNotMatch(info, /birth|\[/i, 'what they asked for is never added for the person');
  assert.doesNotMatch(DB.followUp('info', KMART, USER, req), /member number/);
  assert.match(DB.followUp('chase', KMART, USER, req, { auto: true, ticket: '483920' }), /I sent you a privacy request on 1 December 2026 \(DB-7K2Q9, your case number 483920\)\. I received your automatic reply but haven't heard anything since\./);
  assert.match(DB.followUp('chase', KMART, USER, req), /with a privacy request \(DB-7K2Q9\) and haven't had a reply\./);
  assert.match(DB.followUp('promised', KMART, USER, req), /Thanks for letting me know my account will be deleted \(DB-7K2Q9\)\.\n\nCould you please confirm in writing once it's done, and tell me whether you've kept anything, and why\?/);
  for (const [k, o] of ids) if (k !== 'resend') {
    const t = DB.followUp(k, KMART, USER, req, Object.assign({ asked: ['Address'], ticket: '483920', member: 'KM1' }, o));
    assert.match(t, /^Hi Kmart privacy team,\n\n[\s\S]+\n\nThanks,\nAlex Nguyen$/, k);
    assert.match(t, /DB-7K2Q9/, k + ' keeps the reference');
    assert.match(t, /^[\x20-\x7e\n]+$/, k + ' is plain text');
    assert.deepEqual(DB.checkEmail(DB.withTag(t)), [], k + ' passes the checks before sending');
  }
});

test('only F4 and F5, and only to Australian companies, mention the OAIC', () => {
  const req = { ref: 'DB-7K2Q9', date: '2026-12-01' };
  const OAIC = /If we can't resolve this, my next step is a complaint to the Office of the Australian Information Commissioner \(OAIC\)\./;
  const au = byId('kmart'), global = companies.find(c => c.region === 'global' && c.segment === 'tech'), edu = companies.find(c => c.segment === 'gov_edu');
  const f4 = DB.followUp('refused', au, USER, req, { law: true, ticket: '21234839' });
  assert.match(f4, /\(DB-7K2Q9, your case number 21234839\)/);
  assert.match(f4, /please tell me in writing:\n- which law, and which section, requires you to keep it\n- exactly what personal information you're keeping\n- the date you'll delete or de-identify it\n- that you've deleted everything else and stopped all marketing to me\n\n/);
  assert.match(f4, /Under Australian Privacy Principle 11\.2, information you don't need must be destroyed or de-identified\. Please reply within 30 days\./);
  assert.match(f4, OAIC);
  const f5 = DB.followUp('refused', au, USER, req, { ask: 'strip' });
  assert.match(f5, /To restate my request: please delete the personal information you hold about me, and stop all marketing to me\. I want to keep my account open\.\n\nYou haven't said why you can't do this\./);
  assert.match(f5, OAIC);
  assert.doesNotMatch(DB.followUp('refused', au, USER, req), /keep my account open/);
  for (const law of [true, false]) {
    const g = DB.followUp('refused', global, USER, req, { law });
    assert.match(g, /\n\nPlease reply within one month\.\n\nThanks,/);
    assert.doesNotMatch(g, /OAIC|Privacy Principle|30 days/);
    const e = DB.followUp('refused', edu, USER, req, { law });
    assert.doesNotMatch(e, /OAIC|Privacy Principle/, 'government and education: no regulator named');
  }
  for (const c of companies) for (const [k, o] of [['id', {}], ['form', {}], ['self', {}], ['info', {}], ['chase', {}], ['chase', { auto: true }], ['promised', {}], ['confirm', {}], ['resend', { why: 'bounce' }]]) {
    const t = DB.followUp(k, c, USER, req, o);
    assert.doesNotMatch(t.split('\n').slice(1).join('\n').split(c.name.replace(/\s*\([^()]*\)\s*$/, '')).join(''), /OAIC|Information Commissioner|complaint|lawyer|legal action|\bmedia\b|\breviews?\b/i, c.id + ' ' + k + ': no consequence is mentioned');
  }
  for (const c of companies) for (const law of [true, false]) {
    const t = DB.followUp('refused', c, USER, req, { law });
    assert.equal(OAIC.test(t), c.region === 'AU' && c.segment !== 'gov_edu', c.id);
    assert.doesNotMatch(t.split('\n').slice(1).join('\n'), /lawyer|legal action|\bmedia\b|\breviews?\b/i, c.id);
    assert.deepEqual(DB.checkEmail(DB.withTag(t)), [], c.id);
  }
});

test('segments and company templates change the follow-ups they should', () => {
  const req = { ref: 'DB-7K2Q9', date: '2026-12-01' };
  const purpose = /If the records are kept under the AML\/CTF Act, please confirm they're used only for that purpose and not for marketing\./;
  assert.match(DB.followUp('refused', byId('commbank'), USER, req, { law: true }), purpose);
  assert.match(DB.followUp('refused', byId('pointsbet'), USER, req, { law: true }), /Please keep any self-exclusion in place\. If the records are kept under the AML\/CTF Act/);
  assert.match(DB.followUp('refused', byId('moneyme'), USER, req, { law: true }), /Please confirm which records fall under the 7 years your policy mentions, and that everything else has been deleted\./);
  assert.doesNotMatch(DB.followUp('refused', byId('kmart'), USER, req, { law: true }), purpose);
  assert.match(DB.followUp('self', byId('seek'), USER, req), /such as my SEEK Pass verification records and applications shared with employers\./);
  assert.match(DB.followUp('self', companies.find(c => c.segment === 'tech'), USER, req), /Please also confirm you've asked your advertising partners to delete my data\./);
  assert.doesNotMatch(JSON.stringify(DB.templates()), /21234839|23521|310162|@/, 'no ticket numbers or addresses from real replies in the wording file');
});


test('the ask can be recovered from a sent subject', () => {
  assert.deepEqual(DB.choiceFromSubject(DB.subjectFor('strip', false, 'DB-7K2Q9')), { choice: 'strip', guest: false });
  assert.deepEqual(DB.choiceFromSubject(DB.subjectFor('delete', true, 'DB-7K2Q9')), { choice: 'delete', guest: true });
  assert.equal(DB.choiceFromSubject('hello'), null);
});

test('chase-ups show the date in words', () => {
  const f = DB.followUp('chase', { name: 'Kmart' }, { name: 'Alex', email: 'alex@example.com' }, { ref: 'DB-7K2Q9', date: '2026-11-25' });
  assert.ok(f.includes('I emailed you on 25 November 2026 with a privacy request (DB-7K2Q9)'));
});

test('top five keeps ID in capitals', () => {
  const t = DB.topFive([{ id: 'r', choice: 'delete', info: {}, docs: [{ label: 'ID copies', found: true }, { label: 'Payslips', found: true }] }]);
  assert.equal(t[0].why[0], 'you sent ID copies, payslips');
});

test('rules set many businesses at once, and never touch hand choices or sensitive ones', () => {
  const DB = require('../js/lib.js');
  const NOW = Date.UTC(2026, 11, 15), Y = 365 * 24 * 3600 * 1000;
  const mk = (id, o) => Object.assign({ id, group: 'active', pick: 'strip', choice: 'strip', company: { type: 'Supermarket' }, docs: [] }, o);
  const rows = [
    mk('old6', { last: NOW - 6 * Y, pick: 'delete', choice: 'delete', group: 'old' }),
    mk('old3', { last: NOW - 3 * Y, group: 'old', pick: 'delete', choice: 'delete' }),
    mk('fresh', { last: NOW - 0.2 * Y }),
    mk('bank', { last: NOW - 8 * Y, group: 'safe', pick: 'skip', choice: 'skip', company: { type: 'Bank', sensitive: true } }),
    mk('mine', { last: NOW - 9 * Y, manual: true, choice: 'skip' }),
    mk('unsure', { last: NOW - 9 * Y, group: 'notsure', pick: null, choice: null }),
    mk('job', { last: NOW - 0.5 * Y, group: 'forgotten', judged: { type: { id: 'job' } } }),
    mk('docs', { last: NOW - 2.5 * Y, group: 'forgotten', docs: [{ label: 'Payslips', found: true }] }),
    mk('dating', { last: NOW - 2.5 * Y, company: { type: 'Dating app' } })
  ];
  const rules = DB.newRules();
  assert.deepEqual(rules.map(r => r.on), [false, false, false, false, false, false], 'all off to start');
  rules.find(r => r.id === 'unused').on = true;
  let counts = DB.applyRules(rows, rules, NOW);
  const ch = id => rows.find(r => r.id === id).choice;
  assert.equal(counts.unused, 1);
  assert.equal(ch('old6'), 'delete');
  assert.equal(ch('old3'), 'delete', 'no rule fits, keeps our suggestion');
  assert.equal(ch('bank'), 'skip'); assert.equal(ch('mine'), 'skip'); assert.equal(ch('unsure'), null);
  // Fewer years, and a different choice.
  Object.assign(rules.find(r => r.id === 'unused'), { years: 2, choice: 'skip' });
  counts = DB.applyRules(rows, rules, NOW);
  assert.equal(ch('old3'), 'skip'); assert.equal(ch('docs'), 'skip'); assert.equal(counts.unused, 4);
  // Higher rules win: unused (on) beats docs when both fit.
  rules.find(r => r.id === 'docs').on = true; rules.find(r => r.id === 'jobs').on = true; rules.find(r => r.id === 'recent').on = true;
  DB.applyRules(rows, rules, NOW);
  assert.equal(ch('docs'), 'skip', 'first matching rule decides');
  assert.equal(ch('job'), 'delete', 'job rule beats still-using');
  assert.equal(ch('fresh'), 'strip');
  assert.equal(rows.find(r => r.id === 'job').rule, 'jobs');
  // Turning everything off goes back to our suggestions.
  rules.forEach(r => { r.on = false; });
  DB.applyRules(rows, rules, NOW);
  assert.equal(ch('old3'), 'delete'); assert.equal(ch('docs'), 'strip'); assert.equal(rows.find(r => r.id === 'docs').rule, '');
  assert.equal(ch('mine'), 'skip', 'hand choice kept throughout');
  rules.find(r => r.id === 'apps').on = true;
  DB.applyRules(rows, rules, NOW);
  assert.equal(ch('dating'), 'delete');
});

/* ---------- emails by segment and company (data/templates.json) ---------- */

const byId = id => companies.find(c => c.id === id);
const draftFor = (id, choice, info) => { const c = byId(id); return DB.draft(c, DB.factsFor(c, Object.assign({ scanned: true }, info), USER), choice, USER, {}); };

test('segments and templates on the list are ones the wording file has; no segment means the standard email', () => {
  const T = DB.templates();
  for (const c of companies) {
    if (c.segment !== undefined) assert.ok(Object.keys(T.segments).includes(c.segment), c.id + ': ' + c.segment);
    if (c.template) assert.ok(T.companies[c.template], c.id + ': ' + c.template);
  }
  assert.deepEqual(companies.filter(c => c.template).map(c => c.id + ' ' + c.template).sort(),
    ['moneyme moneyme-records', 'pointsbet pointsbet-amlctf', 'seek seek-account', 'ticketmaster ticketmaster-form', 'trip-com tripcom-dpo']);
  assert.ok(companies.filter(c => c.segment).length > 1700 && companies.slice(0, 305).every(c => c.segment), 'the first 305 all have one');
  assert.equal(byId('duolingo').segment, 'gov_edu');
  assert.equal(byId('seek').segment, 'recruitment');
  assert.equal(byId('twitch').segment, 'tech');
});

test('each segment changes the identifier, the list, the kept-by-law paragraph and the extra line', () => {
  const m = { member: 'AB123456' };
  const bank = draftFor('commbank', 'strip', m);
  assert.match(bank, /My customer number is AB123456\./);
  assert.match(bank, /\n- marketing and profiling data, including data shared with related companies\n/);
  assert.match(bank, /\n\nI understand you must keep some records under the AML\/CTF Act\. Please tell me which records, under which section, and the date you'll delete each\. Please delete everything else\.\n\n/);
  assert.doesNotMatch(bank, /If a law requires you/, 'the segment paragraph replaces the standard one');
  const telco = draftFor('telstra', 'strip', m);
  assert.match(telco, /metadata under data retention law and billing records for tax/);
  assert.match(telco, /\n\nPlease don't disconnect any active service because of this request\.\n\n/);
  const shop = draftFor('coles', 'delete', m);
  assert.match(shop, /My member number is AB123456\./);
  assert.match(shop, /including:\n- my purchase history linked to my loyalty profile\n- my marketing and customer profiles\n/);
  assert.match(shop, /Please remove my name and contact details from anything you keep\./);
  const bet = draftFor('pointsbet', 'strip', m);
  assert.doesNotMatch(bet, /AB123456/, 'betting: a username if we have one, never a guessed number');
  assert.match(bet, /\n\nPlease keep any self-exclusion in place\.\n\n/);
  assert.match(bet, /under the AML\/CTF Act and your licence/);
  const health = draftFor('nib', 'strip', m);
  assert.match(health, /\n\nPlease don't share my health information while handling this\.\n\n/);
  assert.match(DB.draft(companies.find(c => c.type === 'DNA testing'), [], 'delete', USER, { closeOk: true }), /\n- marketing and app usage data\n- any test samples and results you no longer need\n/);
  const air = draftFor('qantas', 'delete', m);
  assert.match(air, /My frequent flyer or member number is AB123456\./);
  assert.match(air, /\n- my saved traveller profiles and preferences\n- copies of travel documents you hold\n/);
  const jobs = draftFor('seek', 'delete');
  assert.match(jobs, /\n- my CV and cover letters\n- notes, references and test results about me\n- my profile in your candidate system\n/);
  assert.match(jobs, /\n\nIf you sent my CV to employers, please tell me which ones\.\n\n/);
  const tech = draftFor('meta', 'delete');
  assert.match(tech, /\n- my advertising profile and interest data\n- data shared with advertising partners\n- data held by your related apps and services\n/);
  assert.match(tech, /\n\nPlease also delete data held outside my account\.\n\n/);
  assert.match(tech, /If a law requires you to keep some records/, 'tech keeps the standard paragraph');
  const edu = draftFor('duolingo', 'delete', m);
  assert.match(edu, /My student or client number is AB123456\./);
  assert.match(edu, /\n\nPlease handle this under the privacy law that applies to you\.\n\n/);
  assert.doesNotMatch(edu, /Privacy Principle|EU and UK/);
  assert.match(DB.draft(byId('equifax-au'), [], 'delete', USER, { closeOk: true }), /I'm not asking you to remove accurate credit information\./);
});

test('the law line: APP 11.2 to Australian companies only, EU and UK rights to Global ones, nothing else cited', () => {
  for (const c of companies) for (const choice of ['strip', 'delete']) {
    const b = draftFor(c.id, choice, { member: 'AB123456' });
    const app = /I'm making this request under Australian Privacy Principle 11\.2\./.test(b), eu = /Please apply the same deletion rights you give your EU and UK users, on the same timeline\./.test(b);
    assert.equal(app, c.region === 'AU' && c.segment !== 'gov_edu', c.id + ' APP 11.2');
    assert.equal(eu, c.region === 'global' && c.segment !== 'gov_edu', c.id + ' EU and UK');
    assert.match(b, c.region === 'AU' ? /within 30 days/ : /within one month/, c.id);
    if (c.region !== 'AU') assert.doesNotMatch(b, /AML\/CTF|data retention law|OAIC|Privacy Act/, c.id + ': no Australian law cited to a Global company');
    assert.doesNotMatch(b, /OAIC|Information Commissioner/, c.id + ': the first email names no regulator');
  }
});

test('sensitive companies: closing the account is only asked for with the tick', () => {
  const bank = byId('commbank');
  const f = DB.factsFor(bank, { scanned: true, member: 'AB123456' }, USER);
  const noTick = DB.draft(bank, f, 'delete', USER, {});
  assert.match(noTick, /\n\nPlease delete my marketing data, old contact details and anything else you aren't required to keep\. I'm not asking you to close my account\.\n\n/);
  assert.doesNotMatch(noTick, /Please close my account|including:/);
  assert.match(DB.draft(bank, f, 'delete', USER, { closeOk: true }), /\n\nPlease close my account and delete all the personal information you hold about me, including:\n/);
  assert.equal(DB.askFor(bank, 'delete', false), 'strip', 'so the subject never says "close my account" without the tick');
  assert.equal(DB.askFor(bank, 'delete', true), 'delete');
  assert.equal(DB.askFor(byId('kmart'), 'delete', false), 'delete');
  for (const c of companies.filter(x => x.sensitive)) assert.doesNotMatch(DB.draft(c, DB.factsFor(c, { scanned: true }, USER), 'delete', USER, {}), /close my account and delete/, c.id);
});

test('every company on the list: first emails pass the checks before sending, with or without the tick', () => {
  let n = 0;
  for (const c of companies) for (const choice of ['strip', 'delete']) for (const closeOk of [false, true]) for (const guest of [false, true]) {
    const body = DB.draft(c, DB.factsFor(c, { scanned: true, member: 'AB123456', orders: 2, marketing: true, savedCard: true }, USER), choice, USER, { closeOk, guest });
    const b = DB.withTag(body);
    assert.deepEqual(DB.checkEmail(b), [], c.id + ' ' + choice);
    assert.ok(DB.wordCount(body) <= 180, c.id + ' ' + choice + ': ' + DB.wordCount(body) + ' words');
    assert.ok(b.endsWith('\nAlex Nguyen\n\nThis request was sent with Stickybeak.'), c.id);
    assert.doesNotMatch(b.split('\n').slice(1).join('\n'), /[^\x20-\x7e\n]/, c.id + ': plain text after the greeting, no em dashes or curly quotes');
    assert.doesNotMatch(b.split('\n')[0], /[()\u2014]/, c.id + ': the greeting uses the short name');
    assert.match(b, /Please treat this email as my request, even if you usually use a form\. To confirm it's me, please send a code to this address rather than asking for ID\./, c.id);
    assert.doesNotMatch(b.split('\n').slice(1).join('\n'), /passport|medicare|birth|password/i, c.id);
    if (c.privacyEmail) {
      const link = 'mailto:' + c.privacyEmail + '?subject=' + encodeURIComponent(DB.subjectFor(choice)) + '&body=' + encodeURIComponent(b);
      assert.ok(link.length < 2000, c.id + ' ' + choice + ': mail link is ' + link.length + ' chars');
    }
    n++;
  }
  assert.equal(n, companies.length * 8);
  assert.ok(companies.filter(c => c.privacyEmail).length >= 1200);
});






test('playbooks: read from the policy or marked as still to check, never customer details', () => {
  for (const c of companies) {
    const p = c.playbook;
    assert.ok([1, 2].includes(p.templateVersion), c.id);
    // Version 2 playbooks were read from the company's policy on 18 Dec. Version 1 came with the bigger list and has nothing in it yet.
    if (p.templateVersion === 2) {
      assert.ok(['email', 'sign in', 'phone'].includes(p.verify), c.id);
      if (p.policyRead) { assert.match(p.policyRead, /^https:\/\//, c.id); assert.equal(p.lastReviewed, '2026-12-18', c.id); }
      else assert.equal(p.lastReviewed, null, c.id);
    }
    assert.doesNotMatch(JSON.stringify(p), /@|\d{6,}/, c.id + ': no addresses or numbers in the playbook');
  }
});

/* ---------- test recipient ---------- */

test('test recipient: off when empty, a fixed address, or self = the signed-in address', () => {
  assert.equal(DB.testRecipient('', 'alex@example.com'), null);
  assert.equal(DB.testRecipient('  ', 'alex@example.com'), null);
  assert.equal(DB.testRecipient('tester@example.com', 'alex@example.com'), 'tester@example.com');
  assert.equal(DB.testRecipient('self', 'alex@example.com'), 'alex+stickybeak@example.com', 'lands in the Stickybeak folder like a reply');
  assert.equal(DB.testRecipient(' SELF ', 'alex+shop@example.com'), 'alex+stickybeak@example.com');
});

test('test recipient: self before sign-in is empty and can never be sent, so nothing falls through to a company', () => {
  assert.equal(DB.testRecipient('self', ''), '');
  assert.equal(DB.testRecipient('self', 'not an address\r\nBcc: x@evil.com'), '');
  assert.throws(() => DB.buildMime(DB.testRecipient('self', ''), 'Subject', 'Body'), /Not a valid recipient/);
});

/* ---------- filing replies that ignore Reply-To ---------- */

test('reference filters: one Gmail search per 25 references, well-formed refs only, no duplicates', () => {
  assert.deepEqual(DB.refFilterQueries([]), []);
  assert.deepEqual(DB.refFilterQueries(['DB-7K2Q9', 'DB-7K2Q9', 'DB-AB3CD']), ['subject:("DB-7K2Q9" OR "DB-AB3CD")']);
  assert.deepEqual(DB.refFilterQueries(['DB-7K2Q9") OR from:(*', 'DB-1O0IL', 'nope', 'DB-7K2Q9X']), [], 'injection, look-alike letters and junk are dropped');
  const refs = Array.from({ length: 30 }, () => DB.makeRef(n => crypto.randomBytes(n)));
  const q = DB.refFilterQueries(refs);
  assert.equal(q.length, 2);
  assert.equal((q[0].match(/"DB-/g) || []).length, 25);
  assert.ok(q.every(x => x.length < 500));
});

/* ---------- renamed from Stickybeak to Stickybeak on 21 Dec 2026 ---------- */

test('new requests use the +stickybeak reply address; summaries written under the old name still read', () => {
  assert.equal(DB.plusAddress('alex@example.com'), 'alex+stickybeak@example.com');
  assert.equal(DB.plusAddress('alex+shop@example.com', DB.OLD_TAG), 'alex+deletebot@example.com');
  const made = DB.formatSummary(ITEMS, companies);
  assert.match(made.text, /--- Stickybeak list v1 ---/);
  const n = DB.parseSummary(made.text, companies).length;
  assert.ok(n >= 1);
  assert.equal(DB.parseSummary(made.text.replace('Stickybeak list v1', 'DeleteBot list v1'), companies).length, n, 'old marker still read');
});

/* ---------- companies that only take requests by phone, post or in the account ---------- */

test('phone, post and in-account routes: shown for the person to do, with what to say, and never an email address', () => {
  const kinds = {};
  for (const c of companies) {
    const o = DB.otherRoute(c, USER);
    if (c.privacyEmail || c.requestFormUrl) { assert.equal(o, null, c.id + ': we email or use the form instead'); continue; }
    if (!o) continue;
    kinds[o.kind] = (kinds[o.kind] || 0) + 1;
    if (o.kind === 'account') { assert.match(o.url, /^https:\/\//, c.id); continue; }
    assert.ok(o.contact.length > 5 && o.contact.length <= 400 && /\d/.test(o.contact), c.id + ': a number or an address');
    assert.doesNotMatch(o.contact, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]|Not for requests/, c.id + ': no address we chose not to use');
    assert.match(o.script, /privacy request/, c.id);
    assert.ok(o.script.includes('alex@example.com') && !/[{}\[\]]/.test(o.script), c.id + ': filled in');
    assert.doesNotMatch(o.script, /Privacy Principle|OAIC|\u2014/, c.id);
  }
  assert.ok(kinds.phone >= 40 && kinds.post >= 20 && kinds.account >= 10, JSON.stringify(kinds));
  const post = DB.otherRoute(byId('budget-direct'), USER);
  assert.equal(post.kind, 'post');
  assert.match(post.script, /^To the Privacy Officer, Budget Direct\n\n[\s\S]*within 30 days[\s\S]*\n\nAlex Nguyen$/);
  assert.equal(DB.otherRoute({ name: 'X', requestMethod: 'phone', otherContact: 'Call us' }, USER), null, 'no number, nothing to show');
  assert.equal(DB.otherRoute({ name: 'X', synthetic: true, requestMethod: 'phone', otherContact: 'Phone 13 13 13' }, USER), null);
});
