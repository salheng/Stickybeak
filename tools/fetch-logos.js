// Finds a logo for each company on the list that has none, and saves it as logos/<id>.png (160px at most).
// Run at our desk, never in the browser: the site itself only ever loads data/logos.json and data/logos-more.json.
//   NODE_PATH=<folder with playwright-core> node tools/fetch-logos.js [--limit 50]
// then: node tools/logos.js
//
// Where it looks, in order, on the company's first sender domain:
//   1. the company's own site: /apple-touch-icon.png, then the icons its home page links to (largest first)
//   2. Google's favicon service, marked thirdParty
// Anything under 64px, blank, or that won't decode is rejected, and the company keeps its initials.
// Every image is redrawn to PNG in a browser canvas, so an SVG's script never reaches the site.
// Safe to run again: companies that already have a logo are skipped. What it found is in research/logos-fetched.json.
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname, '..');
const EXE = process.env.CHROME || process.env.HOME + '/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const file = path.join(root, 'data/companies.json'), logFile = path.join(root, 'research/logos-fetched.json');
const limit = process.argv.includes('--limit') ? +process.argv[process.argv.indexOf('--limit') + 1] : Infinity;
const MIN = 64, MAX = 160, WORKERS = 12;

async function get(url, asText) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 9000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: asText ? 'text/html' : 'image/*,*/*;q=0.5' }, redirect: 'follow', signal: ctl.signal });
    if (!r.ok) return null;
    if (asText) return { text: (await r.text()).slice(0, 400000), url: r.url };
    const type = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 200 || buf.length > 3e6 || /html|json|text\/plain/.test(type)) return null;
    return { buf, type: /^image\//.test(type) ? type : /<svg/i.test(buf.slice(0, 300).toString('latin1')) ? 'image/svg+xml' : 'image/png' };
  } catch (e) { return null; } finally { clearTimeout(timer); }
}
// Icons a home page links to, biggest declared size first. Only links on the company's own site or its CDN path are followed.
function iconLinks(html, base) {
  const out = [];
  (html.match(/<link\b[^>]*>/gi) || []).forEach(tag => {
    const rel = (tag.match(/\brel\s*=\s*["']?([^"'>]+)/i) || [])[1] || '', href = (tag.match(/\bhref\s*=\s*["']([^"']+)["']/i) || [])[1];
    if (!href || !/icon/i.test(rel) || /mask-icon/i.test(rel)) return;
    const size = +((tag.match(/\bsizes\s*=\s*["']?(\d+)x/i) || [])[1] || (/apple-touch/i.test(rel) ? 180 : /\.svg/i.test(href) ? 500 : 32));
    try { const u = new URL(href.replace(/&amp;/g, '&'), base); if (u.protocol === 'https:') out.push({ url: u.href, size }); } catch (e) { /* not a link */ }
  });
  return out.sort((a, b) => b.size - a.size).slice(0, 3);
}

(async () => {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const log = fs.existsSync(logFile) ? JSON.parse(fs.readFileSync(logFile, 'utf8')) : {};
  const todo = data.companies.filter(c => !c.logo && (c.domains || []).length && !(log[c.id] && log[c.id].none)).slice(0, limit);
  const browser = await chromium.launch({ executablePath: EXE });
  const pages = await Promise.all(Array.from({ length: WORKERS }, () => browser.newPage()));
  // Decodes the image, rejects small or blank ones, and returns it as a PNG with what we need to know to show it.
  const toPng = (page, img) => page.evaluate(async ({ src, MIN, MAX }) => {
    const im = new Image();
    im.src = src;
    try { await im.decode(); } catch (e) { return null; }
    const vector = src.startsWith('data:image/svg');
    const w0 = im.naturalWidth || 300, h0 = im.naturalHeight || 300;
    if (!vector && (w0 < MIN || h0 < MIN)) return null;
    if (Math.max(w0, h0) / Math.min(w0, h0) > 6) return null; // a banner, not a mark
    const k = Math.min(MAX / w0, MAX / h0, vector ? 10 : 1);
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(w0 * k)); cv.height = Math.max(1, Math.round(h0 * k));
    const g = cv.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(im, 0, 0, cv.width, cv.height);
    const d = g.getImageData(0, 0, cv.width, cv.height).data;
    let seen = 0, light = 0, lo = 255, hi = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 40) continue;
      const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      seen++; if (y > 235) light++; if (y < lo) lo = y; if (y > hi) hi = y;
    }
    const px = cv.width * cv.height;
    if (seen < px * 0.03 || hi - lo < 24) return null; // empty, or one flat colour
    // Nearly all white on a clear background: it needs a dark tile to be seen.
    return { png: cv.toDataURL('image/png'), darkTile: seen < px * 0.9 && light / seen > 0.92, w: cv.width, h: cv.height };
  }, { src: 'data:' + img.type + ';base64,' + img.buf.toString('base64'), MIN, MAX });

  let next = 0, found = 0, done = 0;
  async function work(page) {
    while (next < todo.length) {
      const c = todo[next++], d = c.domains[0];
      const tries = [{ url: 'https://' + d + '/apple-touch-icon.png', own: true }, { url: 'https://www.' + d + '/apple-touch-icon.png', own: true }];
      let hit = null;
      for (let i = 0; i < tries.length && !hit; i++) {
        const t = tries[i];
        if (t.home) {
          const home = (await get('https://' + d + '/', true)) || (await get('https://www.' + d + '/', true));
          if (home) iconLinks(home.text, home.url).forEach(l => tries.push({ url: l.url, own: true }));
          tries.push({ url: 'https://www.google.com/s2/favicons?domain=' + encodeURIComponent(d) + '&sz=256', own: false });
          continue;
        }
        if (i === 1) tries.push({ home: true });
        const img = await get(t.url);
        const r = img && await toPng(page, img).catch(() => null);
        if (r) hit = { r, t };
      }
      done++;
      if (hit) {
        fs.writeFileSync(path.join(root, 'logos', c.id + '.png'), Buffer.from(hit.r.png.split(',')[1], 'base64'));
        log[c.id] = { file: 'logos/' + c.id + '.png', darkTile: hit.r.darkTile, source: hit.t.url, thirdParty: !hit.t.own };
        found++;
      } else log[c.id] = { none: true };
      if (done % 100 === 0) { console.log(done + ' of ' + todo.length + ' checked, ' + found + ' found'); fs.writeFileSync(logFile, JSON.stringify(log, null, 1) + '\n'); }
    }
  }
  await Promise.all(pages.map(work));
  await browser.close();
  fs.writeFileSync(logFile, JSON.stringify(log, null, 1) + '\n');
  // Put what was found on the list. The list is read again first, in case it changed while this ran.
  let set = 0;
  const fresh = JSON.parse(fs.readFileSync(file, 'utf8'));
  fresh.companies.forEach(c => { const l = log[c.id]; if (!c.logo && l && l.file && fs.existsSync(path.join(root, l.file))) { c.logo = { file: l.file, darkTile: !!l.darkTile, source: l.source, thirdParty: !!l.thirdParty }; set++; } });
  fs.writeFileSync(file, JSON.stringify(fresh, null, 2) + '\n');
  console.log('Checked ' + todo.length + ', found ' + found + '. ' + set + ' logos added to the list; ' + fresh.companies.filter(c => !c.logo).length + ' companies still show initials.');
})().catch(e => { console.error(e); process.exit(1); });
