const test = require('node:test');
const assert = require('node:assert/strict');
const DB = require('../js/lib.js');

const COS = [
  { id: 'coles', name: 'Coles', type: 'Supermarket', domains: ['coles.com.au', 'liquorland.com.au'], privacyEmail: 'privacy@coles.com.au' },
  { id: 'kmart', name: 'Kmart', type: 'Department store', domains: ['kmart.com.au'], privacyEmail: 'kmartprivacyofficer@kmart.com.au' },
  { id: 'tpg', name: 'TPG', type: 'Phone and internet', domains: ['tpg.com.au', 'iinet.net.au'], privacyEmail: 'privacy@tpgtelecom.com.au' },
  { id: 'bank', name: 'Bank', type: 'Bank', domains: ['bank.com.au'], privacyEmail: 'p@bank.com.au', sensitive: true }
];
const ME = 'alex@example.com';
const DAY = 864e5, NOW = Date.now();
const m = (id, from, subject, daysAgo, unsub, to) => ({ id, from, subject, date: NOW - daysAgo * DAY, listUnsubscribe: !!unsub, to: to || 'Alex Nguyen <alex@example.com>' });

/* ---------- sender grouping ---------- */

test('parseFrom handles names, bare addresses and junk', () => {
  assert.deepEqual(DB.parseFrom('"Coles" <Hello@Email.Coles.com.au>'), { name: 'Coles', email: 'hello@email.coles.com.au', domain: 'email.coles.com.au' });
  assert.equal(DB.parseFrom('news@kmart.com.au').domain, 'kmart.com.au');
  assert.equal(DB.parseFrom('not an address'), null);
  assert.equal(DB.parseFrom(''), null);
});

test('baseDomain groups subdomains under the main domain', () => {
  assert.equal(DB.baseDomain('email.coles.com.au'), 'coles.com.au');
  assert.equal(DB.baseDomain('e.qantas.com'), 'qantas.com');
  assert.equal(DB.baseDomain('mail.foo.org.au'), 'foo.org.au');
  assert.equal(DB.baseDomain('foo.co.uk'), 'foo.co.uk');
  assert.equal(DB.baseDomain('a.b.c.example.com'), 'example.com');
});

test('groupInbox puts several domains of one company together', () => {
  const g = DB.groupInbox([
    m('1', 'Coles <news@email.coles.com.au>', 'This week', 3, true),
    m('2', 'Liquorland <hi@liquorland.com.au>', 'Your receipt', 5),
    m('3', 'Coles <orders@coles.com.au>', 'Your order has shipped', 400)
  ], COS, ME);
  assert.equal(g.matched.length, 1);
  assert.equal(g.matched[0].company.id, 'coles');
  assert.equal(g.matched[0].count, 3);
  assert.equal(g.matched[0].marketing, 1);
  assert.equal(g.matched[0].orders, 2);
});

test('groupInbox ignores friends on personal mailboxes and the user themselves', () => {
  const g = DB.groupInbox([
    m('1', 'Sam <sam@gmail.com>', 'Lunch?', 1),
    m('2', 'Me <alex@example.com>', 'note to self', 1),
    m('3', 'Priya <priya@iinet.net.au>', 'hi', 2)
  ], COS, ME);
  assert.equal(g.matched.length, 0);
  assert.equal(g.unmatched.length, 0);
});

test('a system sender on a domain that is also personal mail still matches the company', () => {
  const g = DB.groupInbox([m('1', 'iiNet <noreply@iinet.net.au>', 'Your bill', 3)], COS, ME);
  assert.equal(g.matched.length, 1);
  assert.equal(g.matched[0].company.id, 'tpg');
});

test('unmatched senders are grouped by main domain and named by the sender name', () => {
  const g = DB.groupInbox([
    m('1', 'Fernbrook <news@mail.fernbrook.com.au>', 'News', 1, true),
    m('2', 'Fernbrook <hi@fernbrook.com.au>', 'News', 2, true)
  ], COS, ME);
  assert.equal(g.unmatched.length, 1);
  assert.equal(g.unmatched[0].domain, 'fernbrook.com.au');
  assert.equal(g.unmatched[0].displayName, 'Fernbrook');
});

test('recipient name is taken from To only when the address is the user\'s', () => {
  assert.equal(DB.recipientName('"Alex Nguyen" <alex@example.com>', ME), 'Alex Nguyen');
  assert.equal(DB.recipientName('"Someone" <other@example.com>', ME), '');
  assert.equal(DB.recipientName('"Bob, Jr" <bob@x.com>, "Alex N" <ALEX@example.com>', ME), 'Alex N');
  const g = DB.groupInbox([m('1', 'Kmart <a@kmart.com.au>', 'Hi', 1, false, '"Alex Nguyen" <alex@example.com>')], COS, ME);
  assert.equal(g.matched[0].recipientName, 'Alex Nguyen');
});

/* ---------- company matching ---------- */

test('matchCompany matches exact and parent domains, never partial labels', () => {
  const idx = DB.domainIndex(COS);
  assert.equal(DB.matchCompany('coles.com.au', idx).id, 'coles');
  assert.equal(DB.matchCompany('mail.e.coles.com.au', idx).id, 'coles');
  assert.equal(DB.matchCompany('notcoles.com.au', idx), null);
  assert.equal(DB.matchCompany('coles.com.au.evil.com', idx), null);
  assert.equal(DB.matchCompany('com.au', idx), null);
});

/* ---------- sorting and defaults ---------- */

test('classify: recent account is active, old is old, orders without account signs is a guest guess, sensitive is safe', () => {
  const grp = msgs => DB.groupInbox(msgs, COS, ME).matched[0];
  assert.equal(DB.classify(grp([m('1', 'k <a@kmart.com.au>', 'Welcome to Kmart', 900), m('2', 'k <a@kmart.com.au>', 'Your receipt', 20)]), NOW), 'active');
  assert.equal(DB.classify(grp([m('1', 'k <a@kmart.com.au>', 'Welcome to Kmart', 900), m('2', 'k <a@kmart.com.au>', 'Big sale', 10, true)]), NOW), 'old');
  assert.equal(DB.classify(grp([m('1', 'k <a@kmart.com.au>', 'Order confirmation #123', 900)]), NOW), 'guest');
  assert.equal(DB.classify(grp([m('1', 'b <a@bank.com.au>', 'Your statement', 1)]), NOW), 'safe');
  assert.equal(DB.DEFAULT_CHOICE.active, 'strip');
  assert.equal(DB.DEFAULT_CHOICE.old, 'delete');
  assert.equal(DB.DEFAULT_CHOICE.guest, 'delete');
  assert.equal(DB.DEFAULT_CHOICE.safe, 'skip');
});

test('bodiesToFetch takes a few, account emails first, no duplicates', () => {
  const g = DB.groupInbox([
    m('a', 'k <a@kmart.com.au>', 'Your order has shipped', 1),
    m('b', 'k <a@kmart.com.au>', 'Welcome to Kmart', 900),
    m('c', 'k <a@kmart.com.au>', 'Sale', 5, true),
    m('d', 'k <a@kmart.com.au>', 'Your account password', 30)
  ], COS, ME).matched[0];
  assert.deepEqual(DB.bodiesToFetch(g, 3), ['d', 'b', 'a']);
});

/* ---------- membership numbers ---------- */

test('finds a membership number written in common ways', () => {
  assert.equal(DB.findMemberNumber(['Your member number: PP 0000 1234\nThanks']), 'PP 0000 1234');
  assert.equal(DB.findMemberNumber(['Frequent Flyer number 1234567890 is now active']), '1234567890');
  assert.equal(DB.findMemberNumber(['Membership No. AB12345']), 'AB12345');
  assert.equal(DB.findMemberNumber(['Member #: 99887766']), '99887766');
});

test('same number written two ways counts once', () => {
  assert.equal(DB.findMemberNumber(['Member number: 1234 5678', 'member no 12345678']), '1234 5678');
});

test('leaves it out when unsure: two different numbers, or none', () => {
  assert.equal(DB.findMemberNumber(['Member number: 11112222', 'Member number: 33334444']), null);
  assert.equal(DB.findMemberNumber(['Thanks for being a member!']), null);
  assert.equal(DB.findMemberNumber(['Your member number is below']), null);
});

test('never treats a card number, phone or date as a member number', () => {
  assert.equal(DB.findMemberNumber(['Account number: 4111 1111 1111 1111']), null); // passes Luhn: a card
  assert.equal(DB.findMemberNumber(['Customer number: 0491570006']), null); // mobile
  assert.equal(DB.findMemberNumber(['Member ID: 19940314']), null); // date
});

test('saved card hint', () => {
  assert.equal(DB.hasSavedCardHint(['Paid with Visa ending 4242']), true);
  assert.equal(DB.hasSavedCardHint(['Card ending in ****1234']), true);
  assert.equal(DB.hasSavedCardHint(['Thanks for shopping']), false);
});

test('htmlToText strips tags, scripts and styles', () => {
  const t = DB.htmlToText('<style>x{}</style><p>Member number: <b>AB123456</b></p><script>alert(1)</script>');
  assert.match(t, /Member number:\s+AB123456/);
  assert.doesNotMatch(t, /alert|x\{\}/);
});

/* ---------- email wording ---------- */

const USER = { name: 'Alex Nguyen', email: 'alex@example.com' };
const KMART = COS[1];
const facts = info => DB.factsFor(KMART, Object.assign({ scanned: true }, info), USER);
// The standard email: a company on our list (Australian) with no segment or template of its own.
const BASE = Object.assign({}, KMART, { region: 'AU', segment: undefined, template: undefined, needs: [], playbook: {} });

test('strip it back keeps the account and lists only extras', () => {
  const f = facts({ member: 'AB123456', marketing: true, savedCard: true, orders: 3 });
  const body = DB.draft(BASE, f, 'strip', USER, {});
  assert.match(body, /^Hi Kmart privacy team,\n\nI'm writing from the email address on my account, alex@example\.com\. My member number is AB123456\.\n\n/);
  assert.match(body, /\n\nI want to keep my account open\. Please delete any personal information you no longer need, including:\n- my marketing profile\n- my saved payment cards\n- my phone number\n\n/, 'what we saw comes first');
  assert.doesNotMatch(body, /- my name|- my email address|membership record/, 'what the account needs is not on the list');
  assert.match(body, /\n\nPlease also stop all marketing to me and sharing my information for marketing\.\n\n/);
  assert.match(body, /\n\nI'm making this request under Australian Privacy Principle 11\.2\. Please destroy or de-identify any personal information you no longer need\.\n\n/);
  assert.match(body, /\n\nIf a law requires you to keep some records, please tell me which law and section, what you're keeping, and the date you'll delete it\. Please delete everything else\.\n\n/);
  assert.match(body, /\n\nPlease treat this email as my request, even if you usually use a form\. To confirm it's me, please send a code to this address rather than asking for ID\.\n\n/);
  assert.match(body, /\n\nPlease confirm in writing within 30 days what you deleted and what you kept\. If you need anything else, please ask in one reply\.\n\nThanks,\nAlex Nguyen$/);
});

test('delete everything closes the account, with a short list of what to delete', () => {
  const body = DB.draft(BASE, facts({}), 'delete', USER, {});
  assert.match(body, /^Hi Kmart privacy team,\n\nI'm writing from the email address on my account, alex@example\.com\.\n\nPlease close my account and delete all the personal information you hold about me, including:\n- my phone number\n- my addresses \(including old ones\)\n- my marketing profile\n\n/);
  assert.equal(body.match(/^- /gm).length, 3, 'three items at most');
  assert.ok(DB.wordCount(DB.draft(BASE, facts({ member: 'AB123456' }), 'delete', USER, {})) <= 166, 'no longer than the count EMAILS.md gives for the standard email');
});

test('the same wording for everyone on our list, apart from the law line and the deadline', () => {
  const au = DB.draft(BASE, facts({}), 'delete', USER, {});
  const global = DB.draft(Object.assign({}, BASE, { region: 'global' }), facts({}), 'delete', USER, {});
  assert.match(global, /\n\nPlease apply the same deletion rights you give your EU and UK users, on the same timeline\.\n\n/);
  assert.match(global, /confirm in writing within one month what you deleted/);
  assert.doesNotMatch(global, /Privacy Principle|OAIC|30 days/, 'nothing Australian is cited to a Global company');
  assert.equal(global.replace(/Please apply[^\n]+/, '').replace('one month', ''), au.replace(/I'm making this request[^\n]+/, '').replace('30 days', ''));
  const unlisted = DB.draft(Object.assign({}, BASE, { region: undefined }), facts({}), 'delete', USER, {});
  assert.doesNotMatch(unlisted, /Privacy Principle|EU and UK/, 'no law is named without a region');
});

test('a filled field is never read as wording, and an empty one drops its line', () => {
  const body = DB.draft(BASE, facts({}), 'delete', { name: '{email} [[x]]', email: 'alex@example.com' }, { member: '{name}' });
  assert.match(body, /My member number is \{name\}\./);
  assert.match(body, /Thanks,\n\{email\} \[\[x\]\]$/);
  assert.doesNotMatch(DB.draft(BASE, facts({}), 'delete', USER, {}), /member number|\{|\[\[/);
});

test('guest checkout wording', () => {
  const body = DB.draft(BASE, facts({ orders: 1, member: 'AB123456' }), 'delete', USER, { guest: true });
  assert.match(body, /\n\nI checked out with you as a guest, using this email address, alex@example\.com\.\n\nPlease delete the personal information from my guest checkouts, including:\n/);
  assert.doesNotMatch(body, /member number|close my account/i);
  assert.equal(DB.subjectFor('delete', true), 'Privacy request: please delete my guest checkout details');
});

test('the email is plain text a help desk can read anywhere: no curly quotes, dashes or links', () => {
  for (const choice of ['strip', 'delete']) {
    const body = DB.withTag(DB.draft(KMART, facts({ member: 'AB123456', savedCard: true, marketing: true, orders: 2 }), choice, USER, {}));
    assert.match(body, /^[\x20-\x7e\n]+$/, 'plain ASCII');
    assert.doesNotMatch(body, /https?:|www\./);
    assert.ok(DB.wordCount(DB.withoutTag(body)) <= 180, choice + ' is ' + DB.wordCount(body) + ' words');
  }
});

test('emails never contain card numbers, passwords, ID numbers or birth dates', () => {
  for (const choice of ['strip', 'delete']) {
    const body = DB.draft(KMART, facts({ member: 'AB123456', savedCard: true, marketing: true, orders: 2 }), choice, USER, {});
    assert.doesNotMatch(body, /\b\d{13,19}\b/);
    assert.doesNotMatch(body, /password|passport|licen[cs]e|medicare|birth/i);
  }
});

test('the Stickybeak line is always the last line, once, and goes back if it was deleted or moved', () => {
  const LINE = 'This request was sent with Stickybeak.';
  assert.equal(DB.tagLine(), LINE);
  const b = DB.draft(KMART, facts({}), 'strip', USER, {});
  assert.ok(!b.includes(LINE), 'the draft a person edits has no line to delete');
  const tagged = DB.withTag(b);
  assert.ok(tagged.endsWith('\nAlex Nguyen\n\n' + LINE), 'on its own line after the name');
  assert.equal(DB.withTag(tagged), tagged, 'never twice');
  assert.equal(DB.withTag(LINE + '\n' + b + '\n\n  ' + LINE + '  \n\n'), tagged, 'moved or repeated: back to once, at the end');
  assert.equal(DB.withTag(b.replace('Thanks,', LINE + '\nThanks,')), tagged);
  assert.equal(DB.withoutTag(tagged), b);
  assert.equal(DB.withTag.length, 1, 'no switch to turn it off');
});

test('checks before sending: length, numbers, blanks and the Stickybeak line', () => {
  const ok = DB.withTag(DB.draft(KMART, facts({ member: 'AB123456' }), 'delete', USER, {}));
  assert.deepEqual(DB.checkEmail(ok), []);
  const codes = t => DB.checkEmail(t).map(p => p.code);
  assert.deepEqual(codes(DB.withoutTag(ok)), ['line'], 'the line must be there');
  assert.deepEqual(codes(DB.withTag(DB.withoutTag(ok) + ' word'.repeat(40))), ['words']);
  assert.deepEqual(DB.checkEmail(DB.withTag('word '.repeat(180))), [], '180 is allowed, and the line is not counted');
  assert.deepEqual(codes(DB.withTag('word '.repeat(181))), ['words']);
  assert.deepEqual(DB.checkEmail(DB.withTag('word '.repeat(200)), { resend: true }), [], 'a resend carries the first email, so it may be longer');
  assert.deepEqual(codes(DB.withTag('')), ['empty']);
  for (const blank of ['Thanks,\n[Your name]', 'from {email}.', 'Hi [[x]]', '[add this, or delete this line]', '[your email address]']) assert.deepEqual(codes(DB.withTag('Hi. ' + blank)), ['blank'], blank);
  for (const bad of ['My card is 4111 1111 1111 1111.', 'card number 4111111111111111', 'Passport number: N1234567', 'my licence no 12345678', 'Medicare 2123 45670 1', 'BSB 062-000 and account 12345678',
    'Date of birth: 3 March 1990', 'DOB 03/03/1990', 'I was born on 3 March 1990', 'It is 03/03/1990.', 'My password is hunter2', 'PIN: 4821']) assert.deepEqual(codes(DB.withTag(bad)), ['number'], bad);
  for (const fine of ['My member number is AB123456.', 'I emailed you on 18 December 2026 (DB-7K2Q9, your case number 21234839).', 'I sent it on 18/12/2026.', 'Privacy Principle 11.2, within 30 days.',
    'Please delete copies of my ID and my saved payment cards.', 'under the AML/CTF Act and your licence', 'I applied in 2019.']) assert.deepEqual(DB.checkEmail(DB.withTag(fine)), [], fine);
});

test('facts mark what we found differently from what they might hold', () => {
  const f = facts({ member: 'AB123456' });
  assert.equal(f.find(x => x.label === 'Member number').found, true);
  assert.equal(f.find(x => x.label === 'Phone').found, false);
  assert.equal(f.find(x => x.label === 'Address').found, false);
});

test('factState follows the demo rules', () => {
  assert.equal(DB.factState('need', 'skip'), 'keep');
  assert.equal(DB.factState('law', 'delete'), 'maybe');
  assert.equal(DB.factState('need', 'strip'), 'keep');
  assert.equal(DB.factState('need', 'delete'), 'gone');
  assert.equal(DB.factState('', 'strip'), 'gone');
});

/* ---------- escaping and header safety ---------- */

test('esc escapes HTML special characters', () => {
  assert.equal(DB.esc('<img src=x onerror="a()">&\''), '&lt;img src=x onerror=&quot;a()&quot;&gt;&amp;&#39;');
});

test('cleanHeader strips line breaks so nothing can be injected into headers', () => {
  assert.equal(DB.cleanHeader('Alex\r\nBcc: evil@x.com'), 'Alex Bcc: evil@x.com');
  assert.equal(DB.cleanHeader('a\u2028b\u0000c'), 'a b c');
});

test('names and member numbers from the inbox cannot add headers to the email', () => {
  const evilUser = { name: 'Alex\r\nBcc: evil@x.com', email: 'alex@example.com\nCc: x@y.com' };
  const body = DB.draft(KMART, DB.factsFor(KMART, { scanned: true }, evilUser), 'strip', evilUser, { member: 'AB1\r\nX-Evil: 1' });
  assert.doesNotMatch(body, /\r|\nBcc:|\nCc:|\nX-Evil/);
  const mime = DB.buildMime('privacy@kmart.com.au', 'Subject\r\nBcc: evil@x.com', body);
  const headers = mime.split('\r\n\r\n')[0];
  assert.doesNotMatch(headers, /^Bcc:/m);
  assert.equal(headers.split('\r\n').length, 5);
});

const unQP = q => Buffer.from(q.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8').replace(/\r\n/g, '\n');

test('the body is sent as readable text (quoted-printable), not base64, in lines of 76 at most', () => {
  const body = DB.draft(KMART, facts({ member: 'AB123456' }), 'delete', { name: 'Zoë Nguyễn', email: 'zoe@example.com' }, {}) + '\n1 + 1 = 2 \n';
  const mime = DB.buildMime('privacy@kmart.com.au', 'Privacy request', body);
  const wire = mime.split('\r\n\r\n').slice(1).join('\r\n\r\n');
  assert.ok(wire.split('\r\n').every(l => l.length <= 76 && /^[\x20-\x7e]*$/.test(l)));
  assert.ok(wire.includes('Please close my account and delete'), 'readable on the wire');
  assert.doesNotMatch(wire, /=[0-9A-F]\r\n/, 'an escape is never split across lines');
  assert.equal(unQP(wire), body);
});

test('buildMime refuses a bad recipient and encodes the body', () => {
  assert.throws(() => DB.buildMime('privacy@kmart.com.au\r\nBcc: a@b.com', 's', 'b'));
  assert.throws(() => DB.buildMime('not-an-email', 's', 'b'));
  const mime = DB.buildMime('privacy@kmart.com.au', 'Privacy request', 'Hi ’ there');
  assert.match(mime, /^To: privacy@kmart\.com\.au\r\nSubject: Privacy request\r\n/);
  assert.match(mime, /\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\nHi =E2=80=99 there$/);
  assert.doesNotMatch(DB.rawForGmail('privacy@kmart.com.au', 's', 'b'), /[+/=]/);
});

test('mailto link encodes subject and body and rejects bad addresses', () => {
  const href = DB.mailtoHref('privacy@kmart.com.au', 'Hi\nthere', 'Line 1\nLine & 2');
  assert.equal(href, 'mailto:privacy@kmart.com.au?subject=Hi%20there&body=Line%201%0ALine%20%26%202');
  assert.equal(DB.mailtoHref('a@b.com?bcc=c@d.com', 's', 'b'), '');
});

/* ---------- no double sending ---------- */

test('SendQueue sends one at a time, in order', async () => {
  let inFlight = 0, maxInFlight = 0; const order = [];
  const q = new DB.SendQueue([{ key: 'a' }, { key: 'b' }, { key: 'c' }], async it => {
    inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise(r => setTimeout(r, 5));
    order.push(it.key); inFlight--;
  });
  await q.run();
  assert.equal(maxInFlight, 1);
  assert.deepEqual(order, ['a', 'b', 'c']);
  assert.equal(q.counts().sent, 3);
});

test('SendQueue retry only resends definite failures, never sent or uncertain ones', async () => {
  const calls = {};
  let firstRound = true;
  const q = new DB.SendQueue([{ key: 'ok' }, { key: 'refused' }, { key: 'unclear' }], async it => {
    calls[it.key] = (calls[it.key] || 0) + 1;
    if (firstRound && it.key === 'refused') { const e = new Error('no'); e.definite = true; throw e; }
    if (it.key === 'unclear') throw new Error('network'); // may have gone
  });
  await q.run();
  assert.deepEqual(q.items.map(e => e.status), ['sent', 'failed', 'unknown']);
  firstRound = false;
  await q.run();
  await q.run();
  assert.deepEqual(calls, { ok: 1, refused: 2, unclear: 1 });
  assert.deepEqual(q.items.map(e => e.status), ['sent', 'sent', 'unknown']);
});

test('SendQueue ignores a second run while the first is still going', async () => {
  let n = 0;
  const q = new DB.SendQueue([{ key: 'a' }], async () => { n++; await new Promise(r => setTimeout(r, 10)); });
  await Promise.all([q.run(), q.run(), q.run()]);
  assert.equal(n, 1);
});

test('parseFrom takes the address from the last angle brackets', () => {
  const f = DB.parseFrom('<script>alert(1)</script> <hi@weird-shop.com.au>');
  assert.equal(f.email, 'hi@weird-shop.com.au');
  assert.equal(f.name, '<script>alert(1)</script>');
});

test('banks show account records, not order emails', () => {
  const f = DB.factsFor(COS[3], { scanned: true, orders: 40 }, USER);
  assert.ok(f.some(x => x.label === 'Account records' && !x.found));
  assert.ok(!f.some(x => x.label === 'Order records'));
});

test('buildMime: copies (Cc) and a business name on the To line', () => {
  let m = DB.buildMime('privacy@agency.example', 'Privacy request [DB-7K2Q9]', 'Hi', { cc: ['Info@agency.example', 'privacy@agency.example', 'info@agency.example', 'a@agency.example', 'b@agency.example', 'c@agency.example', 'd@agency.example'] });
  assert.match(m, /^To: privacy@agency\.example\r\nCc: info@agency\.example, a@agency\.example, b@agency\.example, c@agency\.example\r\n/, 'no repeats, never the To address, at most 4');
  assert.doesNotMatch(DB.buildMime('a@b.example', 's', 'b', {}), /^Cc:/m);
  assert.throws(() => DB.buildMime('a@b.example', 's', 'b', { cc: ['not an address'] }));
  m = DB.buildMime('x@smartrecruiters.com', 's', 'b', { toName: 'Coles "Careers" <evil@x>\r\nBcc: y@z' });
  assert.match(m, /^To: "Coles Careers evil x Bcc y z" <x@smartrecruiters\.com>\r\n/, 'quoted, with nothing that could start a new header or address');
  m = DB.buildMime('x@smartrecruiters.com', 's', 'b', { toName: 'Café Careers' });
  assert.match(m, /^To: =\?UTF-8\?B\?[A-Za-z0-9+\/=]+\?= <x@smartrecruiters\.com>\r\n/, 'non-ASCII names are an encoded word, not quoted');
});

test('followUp resend (F7): the first email again under one line saying where it went and why', () => {
  const req = { ref: 'DB-7K2Q9', date: '2026-12-18' };
  const orig = 'Hi Agency privacy team,\n\nPlease close my account and delete all the personal information you hold about me.\n\nThanks,\nAlex\n\nThis request was sent with Stickybeak.';
  const t = DB.followUp('resend', { name: 'Agency' }, { name: 'Alex', email: 'alex@example.com' }, req, { original: orig, was: 'hello@e.agency.example', why: 'marketing' });
  assert.equal(t, 'Hi Agency privacy team,\n\nOn 18 December 2026 I sent a privacy request (DB-7K2Q9) to hello@e.agency.example. That turned out to be a marketing address. So I\'m sending it to you as Agency\'s privacy contact.\n\nPlease close my account and delete all the personal information you hold about me.\n\nThanks,\nAlex');
  assert.ok(DB.withTag(t).endsWith('Thanks,\nAlex\n\nThis request was sent with Stickybeak.'), 'the line stays last, once');
  const why = w => DB.followUp('resend', { name: 'Agency' }, { name: 'Alex', email: 'alex@example.com' }, req, { original: orig, was: 'kim@agency.example', why: w });
  assert.match(why('bounce'), /to kim@agency\.example\. It bounced\. So I'm sending/);
  assert.match(why('left'), /The reply said that person has left\./);
  assert.match(why('unread'), /The reply said that inbox isn't monitored\./);
  assert.match(why('nonsense'), /That turned out to be the wrong place for it\./);
  assert.match(DB.followUp('resend', { name: 'Agency' }, { name: 'Alex', email: 'alex@example.com' }, req, { why: 'left', was: 'not an address' }),
    /^Hi Agency privacy team,\n\nOn 18 December 2026 I sent a privacy request \(DB-7K2Q9\)\. The reply said that person has left\.[\s\S]*Please close my account and delete all the personal information you hold about me\.[\s\S]*Thanks,\nAlex$/, 'no first email to hand: the request is restated');
});
