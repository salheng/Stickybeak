const test = require('node:test');
const assert = require('node:assert/strict');
const data = require('../data/companies.json');
const DB = require('../js/lib.js');
const list = data.companies;
const KEYS = ['id', 'name', 'type', 'domains', 'privacyEmail', 'privacyPolicyUrl', 'checkedOn', 'deletePageUrl', 'requestMethod', 'sensitive', 'warning'];

test('every company follows the schema', () => {
  for (const c of list) {
    for (const k of KEYS) assert.ok(k in c, c.id + ' missing ' + k);
    assert.ok(['email', 'web form', 'in account', 'phone', 'post', null].includes(c.requestMethod), c.id);
    assert.ok(Array.isArray(c.domains) && c.domains.length, c.id);
  }
});

test('ids and sender domains are unique', () => {
  const ids = new Set(), doms = new Map();
  for (const c of list) {
    assert.ok(!ids.has(c.id), 'duplicate id ' + c.id); ids.add(c.id);
    for (const d of c.domains) { assert.ok(!doms.has(d), d + ' in ' + c.id + ' and ' + doms.get(d)); doms.set(d, c.id); }
  }
});

test('every privacy email or form has its source page and the date it was checked', () => {
  for (const c of list) {
    if (c.privacyEmail || c.requestFormUrl) {
      assert.ok(/^https:\/\//.test(c.privacyPolicyUrl), c.id + ' needs a policy link');
      assert.match(c.checkedOn || '', /^\d{4}-\d{2}-\d{2}$/, c.id + ' needs a checked date');
    } else {
      assert.equal(c.checkedOn, null, c.id + ' has no contact, so no checked date');
    }
    if (c.privacyEmail) assert.ok(DB.isEmail(c.privacyEmail), c.id);
  }
});

test('at least 20 companies have a checked contact', () => {
  assert.ok(list.filter(c => c.checkedOn).length >= 20);
});

test('no invented demo companies or example addresses in the real list', () => {
  for (const c of list) {
    assert.ok(!c.demo, c.id);
    assert.doesNotMatch(JSON.stringify(c), /\.example\b|example\.com/, c.id);
  }
});

test('every company has a playbook with no customer details', () => {
  for (const c of list) {
    const p = c.playbook;
    assert.ok(p && Number.isInteger(p.templateVersion), c.id);
    assert.ok(Array.isArray(p.usuallyAsksFor) && Array.isArray(p.extraLines), c.id);
    assert.ok(p.lastReviewed === null || /^\d{4}-\d{2}-\d{2}$/.test(p.lastReviewed), c.id);
    const text = p.usuallyAsksFor.concat(p.extraLines).join(' ');
    assert.doesNotMatch(text, /@|\d{5,}|DB-[A-Z0-9]{5}/, c.id + ' playbook looks like it holds customer details');
  }
});

test('no raw line-separator characters in code (they break regexes)', () => {
  const fs = require('fs'), path = require('path');
  for (const dir of ['js', 'service/src']) for (const f of fs.readdirSync(path.join(__dirname, '..', dir))) {
    if (!f.endsWith('.js')) continue;
    const s = fs.readFileSync(path.join(__dirname, '..', dir, f), 'utf8');
    assert.ok(!/[\u2028\u2029]/.test(s), dir + '/' + f);
  }
});

test('every company has a fasterRoute, only filled when checked on its own site', () => {
  const d = require('../data/companies.json');
  for (const c of d.companies) {
    const f = c.fasterRoute;
    assert.ok(f && 'url' in f && 'type' in f && 'signInNeeded' in f && 'pasteText' in f && 'checkedOn' in f && 'tested' in f, c.id);
    if (f.url) {
      assert.match(f.url, /^https:\/\//, c.id);
      const host = new URL(f.url).hostname;
      assert.ok(c.domains.some(dm => host === dm || host.endsWith('.' + dm)), c.id + ': link must be on the company\'s own site');
      assert.ok(['form', 'in account'].includes(f.type), c.id);
      assert.match(String(f.checkedOn), /^\d{4}-\d{2}-\d{2}$/, c.id);
      assert.ok(!/@|\d{5,}/.test(String(f.pasteText || '')), c.id + ': no customer details');
    } else assert.equal(f.tested, false, c.id);
  }
});

test('au-breaches.json entries have an official https source and a checked date', () => {
  const d = require('../data/au-breaches.json');
  for (const b of d.breaches) {
    assert.match(b.officialNotice, /^https:\/\//);
    assert.match(b.breachDate, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(b.checkedOn, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(b.domains.length);
  }
});

test('every local script and stylesheet link carries its current fingerprint (run: node tools/stamp.js)', () => {
  const fs = require('fs'), path = require('path'), crypto = require('crypto');
  const root = path.resolve(__dirname, '..');
  for (const page of fs.readdirSync(root).filter(f => f.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(root, page), 'utf8');
    for (const m of html.matchAll(/<(?:script[^>]*\ssrc|link[^>]*\shref)="((?:js|css)\/[^"?]+)(\?v=([a-f0-9]+))?"/g)) {
      const v = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, m[1]))).digest('hex').slice(0, 8);
      assert.equal(m[3], v, page + ': ' + m[1] + ' is stale or unstamped');
    }
  }
});

test('the list: about 2,000 companies, each Australian or global, most with a privacy email', () => {
  assert.equal(list.filter(c => c.region === 'AU').length + list.filter(c => c.region === 'global').length, list.length);
  assert.ok(list.length >= 1990 && list.filter(c => c.region === 'AU').length >= 990);
  assert.ok(list.filter(c => c.privacyEmail).length >= 1200);
});

test('ids people have already sent requests under are still on the list, in the same order at the top', () => {
  const first = ['coles', 'kmart', 'target', 'the-good-guys', 'aldi'];
  assert.deepEqual(list.slice(0, 5).map(c => c.id), first);
  for (const id of ['bendigo-bank', 'boost-mobile', 'nrma', 'playstation', 'up-bank', 'amart', 'aami', 'st-george', 'pointsbet', 'moneyme', 'ticketmaster', 'seek', 'trip-com']) assert.ok(list.some(c => c.id === id), id);
  for (const id of ['bendigo', 'boost', 'mynrma', 'sony-playstation', 'up', 'amart-furniture']) assert.ok(!list.some(c => c.id === id), id + ' is the research name for a company already here');
});

test('an address the research could not stand behind is kept apart and never sent to', () => {
  const held = list.filter(c => c.uncheckedEmail);
  assert.ok(held.length > 150);
  for (const c of held) {
    assert.equal(c.privacyEmail, null, c.id + ': a held address is never beside a used one');
    assert.ok(['manual check', 'unconfirmed', 'wrong purpose', 'no source page'].includes(c.uncheckedWhy), c.id);
  }
  for (const c of list) if (c.privacyEmail) {
    assert.doesNotMatch(c.privacyEmail.split('@')[0], /^(unsubscribe|complaints?|sales|feedback|marketing|no-?reply|donotreply)$/, c.id + ': ' + c.privacyEmail);
    assert.equal(c.privacyEmail, c.privacyEmail.toLowerCase(), c.id);
  }
  for (const c of list) assert.ok(!('notes' in c) && !('problems' in c), c.id + ': research notes are not served');
});

test('no contact is used from research that still needs a manual check, unless we confirmed it ourselves since', () => {
  for (const c of list) if (c.verified === 'needs a manual check' && (c.privacyEmail || c.requestFormUrl)) assert.ok(c.playbook.lastReviewed, c.id);
});

test('contacts.json: every contact has an address, its own source page, a checked date, and domains used once', () => {
  const contacts = require('../data/contacts.json').contacts;
  const main = {};
  list.forEach(c => (c.domains || []).forEach(d => { main[DB.baseDomain(d)] = c.id; }));
  const seen = {};
  assert.ok(contacts.length >= 5, 'most of the first 23 are on the main list now');
  for (const c of contacts) {
    assert.ok(c.name && DB.isEmail(c.privacyEmail), c.name);
    assert.match(c.sourceUrl, /^https:\/\//, c.name);
    assert.match(c.checkedOn, /^\d{4}-\d\d-\d\d$/, c.name);
    assert.ok(c.domains.length, c.name);
    for (const d of c.domains) {
      assert.equal(d, DB.baseDomain(d), d);
      assert.ok(!seen[d], 'domain twice: ' + d); seen[d] = true;
      assert.ok(!main[d], d + ' is already in the main company list as ' + main[d]);
    }
  }
});

test('logos: every company with a logo is in one of the two logo files, as a WebP data URI and nothing else', () => {
  const first = require('../data/logos.json'), more = require('../data/logos-more.json');
  const withLogo = list.filter(c => c.logo);
  assert.ok(withLogo.length >= 1300);
  for (const c of withLogo) {
    const uri = first[c.id] || more[c.id];
    assert.match(String(uri), /^data:image\/webp;base64,[A-Za-z0-9+\/=]+$/, c.id);
    assert.match(c.logo.file, /^logos\/[a-z0-9-]+\.(png|svg)$/, c.id);
    assert.equal(typeof c.logo.thirdParty, 'boolean', c.id);
  }
  assert.ok(Object.keys(first).length <= 305, 'the file loaded at the start stays small');
  for (const id of Object.keys(first).concat(Object.keys(more))) assert.ok(list.some(c => c.id === id && c.logo), id + ' has no company');
});
