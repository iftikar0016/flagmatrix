// Edge states of the Studio: unknown scan, input guards, a mobile-only scan, keyboard slider, drawer focus, dismiss.
// Usage: tsx spikes/review-checks.ts <outDir>
import { chromium } from 'playwright';
const out = process.argv[2];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
const t0 = Date.now();
const log = (m: string) => console.log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s ${m}`);
const check = (ok: boolean, what: string) => log(`${ok ? 'PASS' : 'FAIL'} ${what}`);

// 1. A scan the server does not have.
await page.goto('http://127.0.0.1:5180/#/scan/scan-does-not-exist');
await page.waitForTimeout(2500);
check(await page.getByText('not on the server any more').isVisible(), 'unknown scan shows an error');
check(!(await page.locator('.ticker .spin').count()), 'unknown scan stops the spinner');
await page.screenshot({ path: `${out}/check-unknown.png` });

// 2. Guards on the start screen.
await page.goto('http://127.0.0.1:5180/');
await page.getByRole('button', { name: 'Scan', exact: true }).waitFor();
await page.getByText('Flags and viewports').click();
await page.getByLabel('Desktop 1440×900').uncheck();
await page.getByLabel('Mobile 390×844').uncheck();
await page.getByRole('button', { name: 'Scan', exact: true }).click();
check(await page.getByText('Pick at least one viewport.').isVisible(), 'no viewport is refused');
await page.getByLabel('Mobile 390×844').check();

// 3. A mobile-only scan.
await page.getByRole('button', { name: 'Scan', exact: true }).click();
await page.waitForURL(/#\/scan\//);
const scanUrl = page.url();
log('mobile-only scan ' + scanUrl);
await page.getByText('Scan complete').waitFor({ timeout: 240000 });
await page.locator('.fcard .badge.warn').first().waitFor({ timeout: 360000 });
await page.waitForTimeout(1500);
check(!(await page.locator('.vpkey').count()), 'single viewport: no triangle legend');
const ticker = await page.locator('.ticker').textContent();
log('ticker: ' + ticker);
await page.screenshot({ path: `${out}/check-mobile-scan.png`, fullPage: true });

// 4. Keyboard slider and drawer focus on F1.
await page.goto(scanUrl + '/findings/F1');
await page.getByRole('button', { name: 'Approve and apply' }).waitFor({ timeout: 60000 });
const slider = page.getByRole('slider');
await slider.focus();
for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
check((await slider.getAttribute('aria-valuenow')) === '30', 'slider moves with arrow keys (50 → 30)');
await page.getByRole('button', { name: 'Open run' }).click();
check(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'Close'), 'drawer focuses its close button');
await page.keyboard.press('Escape');
check(!(await page.locator('.drawer').count()), 'Escape closes the drawer');
await page.screenshot({ path: `${out}/check-mobile-F1.png`, fullPage: true });

// 5. Dismiss (no change in Flagsmith).
await page.getByRole('button', { name: 'Dismiss' }).click();
await page.getByText('Dismissed. Nothing was changed.').waitFor({ timeout: 15000 });
check(await page.locator('.finding-item.on .badge', { hasText: 'dismissed' }).isVisible(), 'list badge says dismissed');
await page.screenshot({ path: `${out}/check-dismissed.png` });
await page.goto(scanUrl);
await page.waitForTimeout(1500);
check(await page.locator('.fcard .badge', { hasText: 'Fix dismissed' }).isVisible(), 'scan card says Fix dismissed');
await page.screenshot({ path: `${out}/check-dismissed-scan.png` });

// 6. F2 on mobile (crash) in the equation.
await page.goto(scanUrl + '/findings/F2');
await page.waitForTimeout(2000);
await page.screenshot({ path: `${out}/check-mobile-F2.png`, fullPage: true });

log(errors.length ? 'browser errors:\n' + errors.join('\n') : 'no browser errors');
await browser.close();
