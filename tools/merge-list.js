// Merges the researched company list into data/companies.json, the list the site serves.
//   node tools/merge-list.js research/final2000-companies-2026-12-21.json
// then: node tools/segments.js, and node tools/stamp.js if the page changed.
// Safe to run again: the same input gives the same file. Writes what it decided to research/<input name>-merge-report.md.
//
// What it keeps from the list already in the app:
//   - ids, because requests people have already sent are tracked by company id (ALIAS maps the ids the research renamed)
//   - the order (the first companies are the quick first step of the scan, and the strip on the start page)
//   - name, type, playbook, fasterRoute, logo and warning, which were edited by hand
// What it takes from the research: contacts, the policy link and date, sender domains, verified, needs, mustKeep,
// losesOnDelete and otherContact. notes and problems stay in the research file: they're notes for us, not for the site.
//
// An address is only used for sending when it is a checked privacy contact. Otherwise it is kept as uncheckedEmail,
// with uncheckedWhy, and nothing is sent to it:
//   manual check   the research marked the company "needs a manual check"
//   unconfirmed    the address was only seen on other websites, not the company's own pages
//   wrong purpose  an unsubscribe, complaints, sales, feedback or no-reply address
//   no source page no link to the company's own page that gives the address
// An address the app already had, and still has in the research, stays as it was: it was checked when it went in.
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
const F = require(path.join(root, 'js/finder.js')), DB = require(path.join(root, 'js/lib.js'));
const input = process.argv[2];
if (!input) { console.error('Give the research file to merge.'); process.exit(1); }
const file = path.join(root, 'data/companies.json');
const cur = JSON.parse(fs.readFileSync(file, 'utf8'));
const research = JSON.parse(fs.readFileSync(path.resolve(input), 'utf8')).companies;

// research id -> the id the app already uses
const ALIAS = { 'amart-furniture': 'amart', bendigo: 'bendigo-bank', boost: 'boost-mobile', mynrma: 'nrma', 'sony-playstation': 'playstation', up: 'up-bank' };
const PURPOSE = /^(unsubscribe|complaints?|marketing|newsletters?|media|press|investors?|sales|careers?|jobs|recruitment|events?|feedback|no-?reply|donotreply)$/;
const https = u => (typeof u === 'string' && /^https:\/\/[^\s]+$/.test(u) ? u : null);
const cleanDomain = d => String(d || '').toLowerCase().trim().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[\/?#].*$/, '');
const okDomain = d => /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/.test(d);

const byNew = {};
research.forEach(n => {
  const id = ALIAS[n.id] || n.id;
  if (!/^[a-z0-9-]{1,40}$/.test(id)) throw new Error('bad id ' + n.id);
  if (byNew[id]) throw new Error('two research rows for ' + id);
  byNew[id] = n;
});
const curIds = {};
cur.companies.forEach(c => { curIds[c.id] = c; });
// The app's list as it was before this research went in. Its contacts were checked by us, so they are the ones that
// count as "the app's own", however many times this is run.
const baseIds = {};
JSON.parse(fs.readFileSync(path.join(root, 'research/app-list-before-final2000.json'), 'utf8')).companies.forEach(c => { baseIds[c.id] = c; });
const order = cur.companies.map(c => c.id).concat(research.slice().sort((a, b) => (a.listRank || 1e9) - (b.listRank || 1e9)).map(n => ALIAS[n.id] || n.id).filter(id => !curIds[id]));

// Contacts we confirmed ourselves on 18 Dec for businesses that were outside the list then (see tools/build-contacts.js).
const ours = {};
JSON.parse(fs.readFileSync(path.join(root, 'research/contacts-2026-12-18.json'), 'utf8')).contacts.forEach(k => {
  if (k.status === 'confirmed' && !k.heldBack && DB.isEmail(k.privacyEmail) && https(k.sourceUrl)) k.domains.forEach(d => { ours[DB.baseDomain(d)] = k; });
});
const oursDate = JSON.parse(fs.readFileSync(path.join(root, 'research/contacts-2026-12-18.json'), 'utf8')).checkedOn;

const rep = { held: {}, heldForms: [], changed: [], removed: [], keptOld: [], fromOurs: [], sharedDomains: [], noDomains: [], notInResearch: [] };
const hold = (why, c, email) => { (rep.held[why] = rep.held[why] || []).push(c.name + ': ' + email); };
const owner = {};
const out = order.map(id => {
  const c = curIds[id], n = byNew[id], b = baseIds[id];
  if (!n) { rep.notInResearch.push(c.name); c.domains.forEach(d => { owner[d] = id; }); const keep = Object.assign({}, c); delete keep.notes; delete keep.problems; delete keep.segment; delete keep.template; return keep; }
  const name = c ? c.name : String(n.name).trim();
  // Sender domains: the app's own first. A domain belongs to one company only, the first to list it.
  const domains = [];
  (c ? c.domains : []).concat(n.domains || []).map(cleanDomain).forEach(d => {
    if (!okDomain(d) || domains.indexOf(d) !== -1) return;
    if (owner[d] && owner[d] !== id) { rep.sharedDomains.push(d + ': stays with ' + owner[d] + ', not ' + id); return; }
    owner[d] = id; domains.push(d);
  });
  if (!domains.length) rep.noDomains.push(name);

  let email = DB.isEmail(String(n.privacyEmail || '').trim()) ? String(n.privacyEmail).trim().toLowerCase() : null;
  let policy = https(n.privacyPolicyUrl), form = https(n.requestFormUrl), del = https(n.deletePageUrl), method = n.requestMethod || null, checkedOn = n.checkedOn || null;
  const was = b && b.privacyEmail ? b.privacyEmail.toLowerCase() : null;
  let unchecked = null, why = null;
  if (email && email !== was) {
    const issue = F.addressIssue(email), local = email.split('@')[0];
    why = n.verified === 'needs a manual check' ? 'manual check' : /UNCONFIRMED/.test(n.problems || '') ? 'unconfirmed' :
      PURPOSE.test(local) || issue === 'machine' || issue === 'marketing' ? 'wrong purpose' : !policy ? 'no source page' : null;
    if (why) { hold(why, { name }, email); unchecked = email; email = null; }
  }
  if (!email && was) {
    // The research has no usable address where the app had one. If the research couldn't read the company's pages
    // (or only found a weaker address), the app's own address stays; if it read them and found none, it goes.
    if (unchecked || n.verified === 'needs a manual check') {
      rep.keptOld.push(name + ': kept ' + was + (unchecked ? ' (research gave ' + unchecked + ', held: ' + why + ')' : ' (research could not check)'));
      email = was; policy = https(b.privacyPolicyUrl) || policy; checkedOn = b.checkedOn || checkedOn; method = b.requestMethod || method;
      form = form || https(b.requestFormUrl); del = del || https(b.deletePageUrl);
    } else rep.removed.push(name + ': ' + was + ' removed (research checked and found no deletion address)');
  } else if (email && was && email !== was) rep.changed.push(name + ': ' + was + ' -> ' + email);
  if (email && !policy) { hold('no source page', { name }, email); unchecked = email; why = 'no source page'; email = null; }
  // A web form is held to the same standard: not from a company the research couldn't check, unless the app already had it.
  let verified = n.verified || null;
  const keptOwn = !!b && ((email && email === was) || (form && form === b.requestFormUrl && !email));
  if (keptOwn && verified === 'needs a manual check') verified = b.verified && b.verified !== 'needs a manual check' ? b.verified : (b.playbook.lastReviewed ? verified : null);
  if (form && (!policy || (n.verified === 'needs a manual check' && !(b && b.requestFormUrl === form && verified !== null)))) { rep.heldForms.push(name + ': ' + form); form = null; }
  if (email && verified === null) { hold('manual check', { name }, email); unchecked = email; why = 'manual check'; email = null; }
  if (verified === null) verified = n.verified || null;
  // No address from the research, but we read one on the business's own page ourselves on 18 Dec: use ours.
  const mine = !email ? domains.map(d => ours[DB.baseDomain(d)]).filter(Boolean)[0] : null;
  if (mine) {
    email = mine.privacyEmail.toLowerCase(); policy = mine.sourceUrl; checkedOn = oursDate; method = 'email'; verified = 'checked once';
    rep.fromOurs.push(name + ': ' + email + (unchecked ? ' (research gave ' + unchecked + ', held: ' + why + ')' : ''));
    unchecked = null;
  }
  if (!email && !form) checkedOn = null;

  const o = {
    id, name, type: c ? c.type : String(n.type).trim(), domains,
    privacyEmail: email, privacyPolicyUrl: policy, checkedOn, deletePageUrl: del, requestFormUrl: form,
    requestMethod: ['email', 'web form', 'in account', 'phone', 'post'].indexOf(method) !== -1 ? method : null,
    sensitive: !!(n.sensitive || (c && c.sensitive)), warning: (c && c.warning) || n.warning || '',
    playbook: c ? c.playbook : n.playbook, fasterRoute: c ? c.fasterRoute : n.fasterRoute,
    region: String(n.region).toLowerCase() === 'au' ? 'AU' : 'global', logo: c ? c.logo : null,
    verified, needs: Array.isArray(n.needs) ? n.needs : [], mustKeep: n.mustKeep || null,
    losesOnDelete: n.losesOnDelete || null, otherContact: n.otherContact || null
  };
  if (unchecked && !email) { o.uncheckedEmail = unchecked; o.uncheckedWhy = why; }
  if (email && /found via Hunter/.test(n.problems || '')) o.addressSource = 'found by Hunter on the company\'s own site';
  return o;
}).filter(o => o.domains.length);

cur.meta.updated = new Date().toISOString().slice(0, 10);
cur.meta.research = 'Merged by tools/merge-list.js with ' + path.basename(input) + ' (Flashdrive, DeleteBot-research). Companies already here kept their id, name, type, playbook, logo and place in the list; contacts come from the research. needs, mustKeep, losesOnDelete and otherContact are research notes, not shown on the site. The research file also has notes and problems for each company; they are not served.';
cur.meta.unchecked = 'uncheckedEmail is an address the research found that is not used for sending, and uncheckedWhy says why: manual check (the research could not confirm it), unconfirmed (only seen on other websites), wrong purpose (unsubscribe, complaints, sales, feedback), or no source page. Move it to privacyEmail only after someone has checked it on the company\'s own privacy page.';
cur.meta.region = 'AU or global. ' + out.filter(c => c.region === 'AU').length + ' Australian and ' + out.filter(c => c.region !== 'AU').length + ' global. The first scan step checks the first few hundred; the full scan finds the rest by sender domain. Companies with no checked contact are still found and shown, but nothing is sent to them.';
cur.companies = out;
fs.writeFileSync(file, JSON.stringify(cur, null, 2) + '\n');

const n = k => out.filter(k).length;
const sec = (title, list) => '## ' + title + ' (' + list.length + ')\n\n' + (list.length ? list.map(x => '- ' + x).join('\n') : 'None.') + '\n';
const report = '# Merge of ' + path.basename(input) + ' into the app\'s list\n\n' +
  'Made by `tools/merge-list.js`. ' + out.length + ' companies: ' + n(c => c.privacyEmail) + ' with an address the app will send to, ' +
  n(c => c.uncheckedEmail) + ' with an address held back, ' + n(c => !c.privacyEmail && c.requestFormUrl) + ' by web form only, ' +
  n(c => !c.privacyEmail && !c.requestFormUrl) + ' with no route the app can use yet.\n\n' +
  Object.keys(rep.held).sort().map(k => sec('Held back: ' + k, rep.held[k])).join('\n') + '\n' +
  sec('Address changed for a company already in the app', rep.changed) + '\n' +
  sec('Address removed', rep.removed) + '\n' +
  sec('App\'s own address kept', rep.keptOld) + '\n' +
  sec('Address we confirmed ourselves on 18 Dec, used where the research has none it can use', rep.fromOurs) + '\n' +
  sec('Web form held back: the research could not check the company', rep.heldForms) + '\n' +
  sec('In the app but not in the research (left as they were)', rep.notInResearch) + '\n' +
  sec('Sender domain listed under more than one company', rep.sharedDomains) + '\n' +
  sec('Left out: no usable sender domain', rep.noDomains);
const repFile = path.join(root, 'research', path.basename(input).replace(/\.json$/, '') + '-merge-report.md');
fs.writeFileSync(repFile, report);
console.log(out.length + ' companies. Sending to ' + n(c => c.privacyEmail) + ', held back ' + n(c => c.uncheckedEmail) + ' (' + Object.keys(rep.held).map(k => k + ' ' + rep.held[k].length).join(', ') + ').');
console.log('Changed ' + rep.changed.length + ', removed ' + rep.removed.length + ', kept the app\'s own ' + rep.keptOld.length + ', shared domains ' + rep.sharedDomains.length + ', left out ' + rep.noDomains.length + '.');
console.log('Report: ' + path.relative(root, repFile));
