// A full tour of the Studio for design review and README screenshots:
// start screen, the scan while it runs, the finished scan, both findings, approve -> verified -> undo, light theme.
// Usage: tsx spikes/redesign-tour.ts <outDir>
import { chromium } from 'playwright';
const out = process.argv[2];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const t0 = Date.now();
const log = (m: string) => console.log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s ${m}`);
const shot = (name: string, fullPage = false) => page.screenshot({ path: `${out}/${name}.png`, fullPage });

await page.goto('http://127.0.0.1:5180/');
await page.evaluate(() => localStorage.setItem('fm-theme', 'dark'));
await page.reload();
await page.getByRole('button', { name: 'Scan', exact: true }).waitFor();
await page.waitForTimeout(2500);
await shot('tour-start');
await page.getByRole('button', { name: 'Scan', exact: true }).click();
await page.waitForURL(/#\/scan\//);
const scanUrl = page.url();
log('scan started ' + scanUrl);
const started = Date.now();
for (const at of [14, 32, 55]) {
  await page.waitForTimeout(Math.max(0, at * 1000 - (Date.now() - started)));
  await shot(`tour-live-${at}`);
  log('live shot ' + at);
}
await page.getByText('Scan complete').waitFor({ timeout: 240000 });
log('scan complete');
await page.locator('.fcard .badge.warn').nth(1).waitFor({ timeout: 360000 });
log('both proposals ready');
await page.setViewportSize({ width: 1440, height: 1160 });
await page.waitForTimeout(1500);
await shot('tour-scan');
await page.setViewportSize({ width: 1440, height: 900 });
await shot('tour-scan-full', true);

for (const fid of ['F1', 'F2']) {
  await page.goto(scanUrl + '/findings/' + fid);
  await page.getByRole('button', { name: 'Approve and apply' }).waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);
  await shot(`tour-${fid}`);
  await shot(`tour-${fid}-full`, true);
}

await page.goto(scanUrl + '/findings/F1');
const approve = page.getByRole('button', { name: 'Approve and apply' });
await approve.waitFor();
await approve.click();
log('approved F1');
await page.getByText('verified fixed', { exact: true }).or(page.getByText('not fixed', { exact: true })).first().waitFor({ timeout: 150000 });
log('F1: ' + (await page.locator('.approval .stp').last().textContent()));
await page.setViewportSize({ width: 1440, height: 1240 });
await page.waitForTimeout(2500);
await shot('tour-F1-verified');
await page.setViewportSize({ width: 1440, height: 900 });
await page.locator('.side').evaluate((el) => el.scrollTo(0, 260));
await page.waitForTimeout(500);
await shot('tour-F1-verified-scrolled');

await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
await page.waitForTimeout(800);
await page.locator('.side').evaluate((el) => el.scrollTo(0, 0));
await shot('tour-F1-light');
await page.goto(scanUrl);
await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
await page.waitForTimeout(1500);
await shot('tour-scan-light');
await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });

await page.goto(scanUrl + '/findings/F1');
await page.getByRole('button', { name: /Undo/ }).click();
await page.getByText('undone', { exact: true }).first().waitFor({ timeout: 60000 });
log('F1 undone');

const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
for (const [name, url] of [['start', 'http://127.0.0.1:5180/'], ['scan', scanUrl], ['F1', scanUrl + '/findings/F1']] as const) {
  await mobile.goto(url);
  await mobile.waitForTimeout(2500);
  const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  log(`phone ${name}: horizontal overflow ${overflow}px`);
  await mobile.screenshot({ path: `${out}/tour-phone-${name}.png`, fullPage: true });
}
await browser.close();
