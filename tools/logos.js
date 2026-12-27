// Builds data/logos.json and data/logos-more.json: every company logo as a small WebP data URI.
// Each file is fetched whole, so our server never learns which companies are in someone's inbox
// (a request for logos/kmart.png would tell it). logos.json has the first FIRST companies on the list and loads
// at the start; logos-more.json has the rest, smaller, and loads only when one of them is about to be shown.
//
// Source: logos/<company id>.(png|svg), not served (see .assetsignore). companies.json's
// logo.file points at the source. Each logo is fitted into a 72x72 transparent square.
//
// Run after adding or changing a logo:
//   NODE_PATH=<folder with playwright-core> node tools/logos.js
// Uses the same Chromium as tests/browser/e2e.js.
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname, '..');
const EXE = process.env.CHROME || process.env.HOME + '/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const SIZE = 72, QUALITY = 0.9, FIRST = 305, MORE_SIZE = 56, MORE_QUALITY = 0.8;

(async () => {
  const data = JSON.parse(fs.readFileSync(path.join(root, 'data/companies.json'), 'utf8'));
  const browser = await chromium.launch({ executablePath: EXE });
  const page = await browser.newPage();
  const out = {}, more = {};
  for (const [i, c] of data.companies.entries()) {
    if (!c.logo) continue;
    const file = path.join(root, c.logo.file);
    if (!/^logos\/[a-z0-9-]+\.(png|svg)$/.test(c.logo.file) || !fs.existsSync(file)) throw new Error(c.id + ': missing ' + c.logo.file);
    const bytes = fs.readFileSync(file);
    if (file.endsWith('.svg') && /<script|\bon[a-z]+=|foreignObject|href="(?:https?:|javascript:)/i.test(bytes.toString('utf8'))) throw new Error(c.id + ': unsafe SVG');
    const src = 'data:image/' + (file.endsWith('.svg') ? 'svg+xml' : 'png') + ';base64,' + bytes.toString('base64');
    const uri = await page.evaluate(async ({ src, SIZE, QUALITY }) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const w = img.naturalWidth || SIZE, h = img.naturalHeight || SIZE, k = Math.min(SIZE / w, SIZE / h);
      const cv = document.createElement('canvas');
      cv.width = cv.height = SIZE;
      const g = cv.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, (SIZE - w * k) / 2, (SIZE - h * k) / 2, w * k, h * k);
      return cv.toDataURL('image/webp', QUALITY);
    }, i < FIRST ? { src, SIZE, QUALITY } : { src, SIZE: MORE_SIZE, QUALITY: MORE_QUALITY });
    if (!uri.startsWith('data:image/webp;base64,')) throw new Error(c.id + ': WebP encoding failed');
    (i < FIRST ? out : more)[c.id] = uri;
  }
  await browser.close();
  [['data/logos.json', out], ['data/logos-more.json', more]].forEach(([name, set]) => {
    const json = JSON.stringify(set, null, 0).replace(/","/g, '",\n"') + '\n';
    fs.writeFileSync(path.join(root, name), json);
    console.log(name + ': ' + Object.keys(set).length + ' logos, ' + Math.round(json.length / 1024) + ' KB');
  });
})().catch(e => { console.error(e.message); process.exit(1); });
