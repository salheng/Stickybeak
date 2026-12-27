// Fills each company's `segment` in data/companies.json from its `type`, and sets `template` for the few
// companies with their own email wording. The wording itself is in data/templates.json, keyed by these ids.
// Source of the map: EMAILS.md section 6 (Flashdrive, DeleteBot-research), plus the types it left out.
//
// Run after adding companies or changing a type, then check the result by hand:
//   node tools/segments.js          writes the file
//   node tools/segments.js --check  changes nothing, fails if a company would change
//   node tools/segments.js --list   also prints every type and the segment it gets
const fs = require('fs'), path = require('path');
const file = path.resolve(__dirname, '../data/companies.json');

const MAP = {
  finance: ['Bank', 'Super fund', 'Super and banking', 'Insurer', 'Motoring club and insurer', 'Buy now pay later', 'Buy now, pay later',
    'Credit reporting', 'Credit', 'Loans', 'Investing app', 'Share trading', 'Money transfer', 'Payments', 'Crypto'],
  telco: ['Phone and internet', 'Phone', 'Internet', 'Energy', 'Internet and energy', 'Tolls'],
  retail: ['Fashion', 'Online fashion', 'Department store', 'Furniture', 'Supermarket', 'Grocer', 'Pet store', 'Beauty', 'Electronics store',
    'Electronics', 'Electronics and furniture', 'Retail', 'Liquor store', 'Auto parts', 'Car parts', 'Hardware store', 'Hardware', 'Office supplies',
    'Loyalty program', 'Warehouse club', 'Shopping app', 'Online marketplace', 'Jewellery', 'Books', 'Bookshop', 'Homewares', 'Baby store',
    'Outdoor retail', 'Sports and outdoors', 'Shoes', 'Tools', 'Toys', 'Photo printing', 'Printing', 'Meal kits', 'Fast food app', 'Food delivery',
    'Restaurant app', 'Juice bar app', 'Gym', 'Fitness', 'Cinemas', 'Event tickets', 'Ticketing', 'Post and parcels', 'Classifieds', 'Car listings',
    'Real estate', 'Property listings', 'Rental applications', 'Odd jobs', 'Tradies'],
  gambling: ['Betting', 'Casino and hotel', 'Lotteries'],
  health: ['Health insurer', 'Health insurance', 'Pharmacy', 'Optometrist', 'Health provider', 'Doctor bookings', 'Telehealth', 'DNA testing',
    'Online health store', 'Wellbeing app'],
  travel: ['Airline', 'Travel booking', 'Hotels', 'Accommodation', 'Travel agent', 'Car hire', 'Travel search', 'Car share', 'Rides',
    'Rides and food delivery', 'Taxis', 'E-scooters', 'Motoring club'],
  recruitment: ['Jobs', 'Job site'],
  // Learning app (Duolingo) is education: decided 21 Dec 2026.
  gov_edu: ['Education app', 'Learning app'],
  tech: ['Streaming', 'Streaming and pay TV', 'TV streaming', 'Social media', 'Games', 'Gaming', 'Tech', 'Tech company', 'Software', 'Chat',
    'Video calls', 'Email', 'Email marketing', 'Cloud storage', 'Notes app', 'Design app', 'Design tool', 'AI app', 'VPN', 'Password manager',
    'Domains', 'Websites', 'Dating', 'Dating app', 'Fitness app', 'Fitness devices', 'Phone app', 'Publishing', 'Audiobooks', 'Family history']
};
// Per-company wording (EMAILS.md section 5). SEEK Pass and Upwork have templates too, but aren't on the list yet.
const TEMPLATE = { ticketmaster: 'ticketmaster-form', seek: 'seek-account', 'trip-com': 'tripcom-dpo', pointsbet: 'pointsbet-amlctf', moneyme: 'moneyme-records' };

const byType = {};
Object.keys(MAP).forEach(seg => MAP[seg].forEach(t => { byType[t.toLowerCase()] = seg; }));

// The bigger list has hundreds of types, so after the exact names above come these patterns, first match wins.
// null means the standard email: data brokers, charities, comparison sites and anything else the segment wording doesn't fit.
// A first pass. Check new companies by hand (run with --list to see every type and where it went).
const RULES = [
  [null, /data broker|people search|data enrichment|background check|tenancy database|identity (resolution|verification|data)|audience|ad tech|ad exchange|ad verification|attribution|location data|marketing (data|identity)|contact data|web panel|foot-traffic|email finder|face search|fraud|biometric|session recording|product analytics|crm and marketing|customer (engagement|feedback|identity|messaging|support)|social listening|media and social monitoring|digital id\b/],
  [null, /comparison|charity|fundrais|petition|^union$|membership org|advocacy|blood donation|research panel|survey|market research|investment (newsletter|research)|markets news|charting|childcare|school hours care|school care|payroll|accounting|expense management|property (data|settlement)|parking|debt collector|prize home/],
  // State-owned: water retailers and transport cards answer to state privacy law, like the rest of government.
  ['gov_edu', /water retailer|public transport|transport card/],
  ['tech', /virtual cycling|event groups|messaging and payments|health devices/],
  ['retail', /^scooters$/],
  ['health', /health insur/],
  ['finance', /credit union|payments for/],
  ['tech', /games? (publisher|store)|indie game|\bpdf\b|photo and beauty|tech media|ai coding|online coding/],
  ['retail', /health food|supplements|sports nutrition|trading cards|cashback|restaurant booking|pet (store|services)|vet chain|eyewear|hospitality/],
  ['recruitment', /recruit|\bjobs?\b|applicant|talent|labour hire|employment services|executive search|pre-employment|pre-hire|psychometric|video interviews|employer|workforce|freelance|graduate/],
  ['gambling', /betting|casino|lotter/],
  ['finance', /insur|\bbank|super fund|\bloans?\b|lender|lending|credit|invest|broker|share trading|money|payment|crypto|card network|charge card|wallet|foreign exchange|currency|\bcfd\b|car finance|funds and/],
  ['health', /health|pharmac|optomet|doctor|telehealth|\bdna\b|patholog|radiolog|hospital|medical|dental|\bivf\b|aged care|home care|\bndis\b|cancer care|gp service|wellbeing/],
  ['telco', /telco|\bmvno\b|internet provider|satellite internet|energy|gas retailer|toll/],
  ['gov_edu', /universit|\btafe\b|\brto\b|private college|government|school|classroom|education|learning|homework|study|tutoring|coding courses|kids coding|online courses|academic|kids maths/],
  ['travel', /airline|travel|hotel|accommodation|car hire|cruise|rideshare|\brides\b|taxi|scooter|flight|\btour|hostel|campervan|caravan|ferry|\brail\b|resort|holiday park|serviced apartment|timeshare|car share|booking site|attraction/],
  ['retail', /fashion|apparel|wear\b|footwear|shoes|sneaker|lingerie|store|retail|supermarket|grocer|liquor|furniture|mattress|homewares|kitchen|cookware|bedding|lighting|candles|beauty|cosmetics|skincare|jewellery|watch brand|luxury|sunglasses|bags|toys|hobbies|\bbooks\b|stationery|craft|office supplies|printer supplies|industrial supplies|baby|garden|hardware store|^hardware$|^tools$|woodworking tools|tyres?|auto parts|car (listings|marketplace|auctions|dealer|maker|servicing)|smash repair|windscreen|bicycles|sporting goods|golf|outdoor|motocross|gym|fitness|leisure|cinema|ticket|concert|theme park|water park|zoo|entertainment centre|fast (food|casual)|cafe|coffee|restaurant|bakery|doughnut|bubble tea|\bpub\b|dining|meal|food delivery|juice|chocolate|marketplace|loyalty|rewards|deals|competitions|subscription box|paid membership|classifieds|online auctions|real estate|property|rental|strata|home services|plumbing|pest control|self storage|moving|courier|post and parcels|direct selling|\bclubs?\b|sporting (body|league)|sports body|motorsport|photo (books|printing)|print(ing| on demand)|shopping|discount|department|pools|bbq|tea \+|appliance|refurbished/],
  ['tech', /\bai\b|\bapps?\b|software|streaming|social|\bgames?\b|gaming|\bvpn\b|password|cloud|email|chat|messaging|video|music|podcast|browser|search|web hosting|domains|code hosting|smart |wearable|phones?|computers?|cameras?|drones|printers|\btvs\b|audio|security|authenticator|to-do|task manager|project management|scheduling|\bpdf\b|e-signature|document|file transfer|remote access|translation|photo|image sharing|dating|blog|forum|q&a|wiki|encyclopedia|review|whiteboard|presentations|automation|database|design|stock images|creator|live |meetings|digital|e-books|comics|reading|lyrics|film|anime|radio|news|magazine|media|weather|memes|how-to|site$|robot vacuum|online forms|sheet music|guitar|chess|maths|paraphrasing|computational|karaoke|family (history|location)|genealogy|electronics|pop culture|crowdfunding|ev charging/]
];
function segmentOf(type) {
  const t = String(type || '').toLowerCase();
  if (Object.prototype.hasOwnProperty.call(byType, t)) return byType[t];
  for (const [seg, re] of RULES) if (re.test(t)) return seg;
  return undefined; // no rule fits: the standard email
}

const check = process.argv.includes('--check');
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const counts = {}, plain = {}, changed = [], seen = {}, flips = [];
data.companies = data.companies.map(c => {
  const seg = segmentOf(c.type) || null;
  counts[seg || 'standard email'] = (counts[seg || 'standard email'] || 0) + 1;
  seen[c.type] = seg || 'standard email';
  if (segmentOf(c.type) === undefined) plain[c.type] = (plain[c.type] || 0) + 1;
  const tpl = TEMPLATE[c.id] || null;
  // sensitive means "suggest Skip, and only ask to close the account with the tick": banks, insurers, super, health and betting.
  // For companies that came with the bigger list (playbook version 1) it follows the segment, because the research flag
  // was uneven there: it marked some shops and news sites and missed some lenders. The first 305 were set by hand and stay.
  if (c.playbook && c.playbook.templateVersion !== 2) {
    const was = !!c.sensitive;
    const now = ['finance', 'health', 'gambling'].includes(seg) || (was && (!['retail', 'tech', 'travel'].includes(seg) || /club|dna|health|fitness|smart ring|family history/i.test(c.type)));
    if (now !== was) { c = Object.assign({}, c, { sensitive: now }); flips.push(c.name + (now ? ' (now sensitive)' : ' (no longer)')); changed.push(c.id); }
  }
  if ((c.segment || null) !== seg || (c.template || null) !== tpl) changed.push(c.id);
  // segment and template sit straight after type, so they're easy to check by eye. No segment means the standard email.
  const out = {};
  Object.keys(c).forEach(k => {
    if (k === 'segment' || k === 'template') return;
    out[k] = c[k];
    if (k === 'type') { if (seg) out.segment = seg; if (tpl) out.template = tpl; }
  });
  return out;
});
data.meta.segment = "segment picks the email wording for the kind of company (finance, telco, retail, gambling, health, travel, recruitment, gov_edu, tech), filled from type by tools/segments.js: a first pass that still needs checking by hand. No segment means the standard email. template is optional: the id of a company's own wording. Both are keys in data/templates.json. Order: template, then segment, then the standard email.";
if (process.argv.includes('--list')) Object.keys(seen).sort().forEach(t => console.log(seen[t] + '\t' + t));
console.log(Object.keys(counts).sort().map(k => k + ' ' + counts[k]).join(', '));
if (flips.length) console.log(flips.length + ' sensitive flags changed to match the segment, for example: ' + flips.slice(0, 12).join(', '));
const none = Object.keys(plain);
if (none.length) console.log('No rule fits these types, so they get the standard email: ' + none.sort().join('; '));
if (check) { if (changed.length) { console.error('Would change: ' + changed.join(', ')); process.exit(1); } console.log('All ' + data.companies.length + ' companies are up to date.'); }
else { fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n'); console.log('Wrote ' + data.companies.length + ' companies, ' + changed.length + ' changed.'); }
