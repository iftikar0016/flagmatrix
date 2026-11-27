// Does a fully synthetic route.fulfill (no real request) work for the SDK's cross-origin POST /identities/?
import { chromium } from 'playwright';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const methods: string[] = [];
await ctx.route(/\/api\/v1\/(flags|identities)\//, async (route) => {
  methods.push(route.request().method());
  const body = JSON.parse(route.request().postData() || '{}');
  await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
    json: { identifier: body.identifier, traits: [], flags: [
      { feature: { id: 1, name: 'promo_banner', type: 'MULTIVARIATE' }, enabled: true, feature_state_value: 'tall' },
      { feature: { id: 2, name: 'sticky_checkout_bar', type: 'STANDARD' }, enabled: true, feature_state_value: null },
    ] } });
});
await ctx.route(/events\.api\.flagsmith\.com|\/analytics\/flags\//, (r) => r.fulfill({ status: 202, body: '{}', headers: { 'access-control-allow-origin': '*' } }));
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto('http://127.0.0.1:5173/');
await page.getByRole('button', { name: 'Add Stoneware Mug to cart' }).click();
await page.goto('http://127.0.0.1:5173/#/cart');
console.log('methods intercepted:', methods, 'tall visible:', await page.getByTestId('promo-tall').isVisible(), 'sticky:', await page.getByTestId('sticky-checkout-bar').isVisible());
try { await page.getByRole('button', { name: 'Checkout' }).filter({ visible: true }).click({ timeout: 3000 }); console.log('click OK'); }
catch (e: any) { console.log('click FAILED:', e.message.split('\n').filter((l: string) => /intercepts|Timeout/.test(l)).slice(0, 3).join(' | ')); }
await browser.close();
