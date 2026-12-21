// Builds data/strip-logos.json: the logos in the moving strip on the start page, as WebP data URIs.
// The strip is dark and shows logos alone, so these are separate from data/logos.json (which sits on white tiles):
// each one has a clear background and is the brand's light version where the usual logo is dark.
// Everyone gets the same file, so fetching it says nothing about which companies a person deals with.
//
// Source: logos/strip/<company id>.(svg|png), not served (see .assetsignore). Where each came from: logos/strip/SOURCES.md.
// Each logo is cropped to what's visible, then sized to the same height (three times the height it's shown at),
// or to the widest allowed if it's a long wordmark. A company with no file here is left out of the strip.
//
// Run after adding or changing a strip logo:
//   NODE_PATH=<folder with playwright-core> node tools/strip-logos.js
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname, '..');
const EXE = process.env.CHROME || process.env.HOME + '/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
// Shown 30px high and at most 150px wide (css/styles.css, .track img).
const H = 90, MAXW = 450, QUALITY = 0.92;

(async () => {
  const data = JSON.parse(fs.readFileSync(path.join(root, 'data/companies.json'), 'utf8'));
  const dir = path.join(root, 'logos/strip');
  const known = {};
  data.companies.forEach(c => { known[c.id] = true; });
  fs.readdirSync(dir).forEach(f => {
    const m = f.match(/^([a-z0-9-]+)\.(svg|png)$/);
    if (m && !known[m[1]]) throw new Error(f + ': no company with that id');
  });
  const browser = await chromium.launch({ executablePath: EXE });
  const page = await browser.newPage();
  const out = {};
  for (const c of data.companies) {
    const file = ['svg', 'png'].map(e => path.join(dir, c.id + '.' + e)).filter(f => fs.existsSync(f))[0];
    if (!file) continue;
    const bytes = fs.readFileSync(file);
    if (file.endsWith('.svg') && /<script|\bon[a-z]+=|foreignObject|href="(?:https?:|javascript:)/i.test(bytes.toString('utf8'))) throw new Error(c.id + ': unsafe SVG');
    const src = 'data:image/' + (file.endsWith('.svg') ? 'svg+xml' : 'png') + ';base64,' + bytes.toString('base64');
    const r = await page.evaluate(async ({ src, H, MAXW, QUALITY }) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      // Drawn large first, so the crop and the final size are both sharp.
      const w0 = img.naturalWidth || 300, h0 = img.naturalHeight || 300, k0 = Math.min(1600 / w0, 800 / h0);
      const big = document.createElement('canvas');
      big.width = Math.max(1, Math.round(w0 * k0)); big.height = Math.max(1, Math.round(h0 * k0));
      const bg = big.getContext('2d');
      bg.imageSmoothingQuality = 'high';
      bg.drawImage(img, 0, 0, big.width, big.height);
      const d = bg.getImageData(0, 0, big.width, big.height).data;
      let x0 = big.width, y0 = big.height, x1 = -1, y1 = -1, solid = 0;
      for (let y = 0; y < big.height; y++) for (let x = 0; x < big.width; x++) {
        const a = d[(y * big.width + x) * 4 + 3];
        if (a > 250) solid++;
        if (a > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      if (x1 < 0) return { error: 'nothing visible' };
      const cw = x1 - x0 + 1, ch = y1 - y0 + 1, k = Math.min(H / ch, MAXW / cw);
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(cw * k)); cv.height = Math.max(1, Math.round(ch * k));
      const g = cv.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(big, x0, y0, cw, ch, 0, 0, cv.width, cv.height);
      // The four corners of the crop, to catch a logo that still has a box baked in.
      const corner = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].filter(p => d[(p[1] * big.width + p[0]) * 4 + 3] > 250).length;
      return { uri: cv.toDataURL('image/webp', QUALITY), w: cv.width, h: cv.height, filled: solid / (cw * ch), corner };
    }, { src, H, MAXW, QUALITY });
    if (r.error || !r.uri.startsWith('data:image/webp;base64,')) throw new Error(c.id + ': ' + (r.error || 'WebP encoding failed'));
    if (r.corner === 4 && r.filled > 0.97) console.log('  note: ' + c.id + ' fills its whole box, so it may still have a background');
    out[c.id] = r.uri;
  }
  await browser.close();
  const json = JSON.stringify(out, null, 0).replace(/","/g, '",\n"') + '\n';
  fs.writeFileSync(path.join(root, 'data/strip-logos.json'), json);
  console.log(Object.keys(out).length + ' strip logos, ' + Math.round(json.length / 1024) + ' KB');
})().catch(e => { console.error(e.message); process.exit(1); });
