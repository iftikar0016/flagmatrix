// Scan in the Studio, then approve -> verify -> undo for every finding, like a person would.
import { chromium } from 'playwright';
const out = process.argv[2];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const t0 = Date.now();
const log = (m: string) => console.log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s ${m}`);
await page.goto('http://127.0.0.1:5180/');
await page.getByRole('button', { name: 'Scan', exact: true }).click();
await page.waitForURL(/#\/scan\//);
const scanUrl = page.url();
await page.getByText('Scan complete').waitFor({ timeout: 240000 });
log('scan complete');
await page.waitForTimeout(4000);
await page.screenshot({ path: `${out}/both-scan.png`, fullPage: true });
for (const fid of ['F1', 'F2']) {
  await page.goto(scanUrl + '/findings/' + fid);
  const approve = page.getByRole('button', { name: 'Approve and apply' });
  await approve.waitFor({ timeout: 360000 });
  log(`${fid}: proposal: ` + (await page.locator('.approval h3').first().textContent()));
  await page.screenshot({ path: `${out}/both-${fid}-proposal.png` });
  await approve.click();
  const result = page.getByText('verified fixed', { exact: true }).or(page.getByText('not fixed', { exact: true })).or(page.getByText('failed', { exact: true }));
  await result.first().waitFor({ timeout: 120000 });
  log(`${fid}: ` + (await page.locator('.approval .stp').last().textContent()));
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}/both-${fid}-verified.png` });
  await page.getByRole('button', { name: /Undo/ }).click();
  await page.getByText('undone', { exact: true }).first().waitFor({ timeout: 60000 });
  log(`${fid}: undone`);
}
await browser.close();
