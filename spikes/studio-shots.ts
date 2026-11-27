// Full-resolution screenshots of Studio pages for design review. Usage: tsx spikes/studio-shots.ts <outDir> <hashPath> [...]
import { chromium } from 'playwright';
const [out, ...paths] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto('http://127.0.0.1:5180/');
for (const [i, p] of paths.entries()) {
  await page.evaluate((h) => { location.hash = h; }, p);
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${out}/studio-${i}.png`, fullPage: true });
  console.log('saved', i, await page.evaluate(() => location.hash + ' h=' + document.body.scrollHeight));
}
await browser.close();
