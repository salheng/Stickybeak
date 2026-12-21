#!/usr/bin/env node
/*
 * Lists the requests from a run that could only go to a weak address (job site, automatic, marketing),
 * and whether our lists now have the business's privacy address.
 * Usage: node tools/needs-right-address.js <sends.json> [research/needs-right-address.json]
 *   sends.json: [{ "name": "Business as shown on the send screen", "to": "address it went to" }]
 * The output holds one person's own contacts, so it is in .gitignore: never commit it.
 */
const path = require('path');
const root = path.resolve(__dirname, '..');
const DB = require(root + '/js/lib.js'); const F = require(root + '/js/finder.js');
const list = require(root + '/data/companies.json').companies;
const dir = {}; require(root + '/data/contacts.json').contacts.forEach(c => c.domains.forEach(d => { dir[d] = c; }));
const idx = DB.domainIndex(list);
const sends = require(path.resolve(process.argv[2]));
const count = {}, out = [];
for (const s of sends) {
  const to = s.to.toLowerCase(), issue = F.addressIssue(to), host = to.split('@')[1];
  count[issue || 'fine'] = (count[issue || 'fine'] || 0) + 1;
  if (!issue || issue === 'personal') continue;
  const plat = F.platformOf(host);
  const hit = plat ? F.companyByName(s.name, list) : DB.matchCompany(host, idx);
  const d = !hit && !plat ? dir[DB.baseDomain(host)] : null;
  const right = (hit && hit.privacyEmail) || (d && d.privacyEmail) || null;
  out.push({ sentTo: to, issue, domain: plat ? null : DB.baseDomain(host), platform: plat ? (plat.name || plat.words) : null, businessHint: s.name, bounced: null,
    onListAs: hit ? hit.id : d ? d.name : null, rightAddress: right });
}
console.log(JSON.stringify(count), out.length, 'weak;', out.filter(o => o.rightAddress).length, 'already have a right address;', out.filter(o => o.onListAs && !o.rightAddress).length, 'on list without one');
console.log(out.slice(0, 60).map(o => [o.issue, o.sentTo, o.businessHint, o.onListAs, o.rightAddress].join(' | ')).join('\n'));
if (process.argv[3]) require('fs').writeFileSync(process.argv[3], JSON.stringify({ meta: { about: 'Businesses from the first real run (18 Dec 2026) that could only be reached through a weak address. sentTo is where the request went; issue is what is wrong with it (platform, machine or marketing); bounced is null where not recorded. Fill in rightAddress only from the business\'s own privacy page, then add the business to data/companies.json or data/contacts.json: the next Check my replies re-sends to it. Private: holds one person\'s own contacts, so it is not committed.', made: '2026-12-21', sends: sends.length, counts: count }, businesses: out }, null, 2) + '\n');
