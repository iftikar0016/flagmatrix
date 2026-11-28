// Scan through a Studio wired to a server with an invalid Anthropic key; capture the fallback warnings.
import { chromium } from 'playwright';
const [out, base] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(base);
await page.getByRole('button', { name: 'Scan', exact: true }).click();
await page.waitForURL(/#\/scan\//);
const scanUrl = page.url();
await page.getByText('Scan complete').waitFor({ timeout: 240000 });
await page.getByText(/fell back to built-in rules/).waitFor({ timeout: 180000 });
await page.waitForTimeout(3000);
await page.screenshot({ path: `${out}/badkey-scan.png` });
await page.goto(scanUrl + '/findings/F1');
await page.getByRole('button', { name: 'Approve and apply' }).waitFor({ timeout: 180000 });
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/badkey-finding.png`, fullPage: true });
console.log('log:', (await page.locator('.log').innerText()).replace(/\s+/g, ' ').slice(0, 900));
await browser.close();
