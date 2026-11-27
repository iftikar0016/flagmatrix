/**
 * De-risk spike: can Playwright force flag values served to the real @flagsmith/flagsmith browser SDK,
 * and can it block the SDK's events/analytics calls? Run: npx tsx spikes/intercept-spike.ts
 */
import http from 'node:http';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { loadEnv } from '../engine/src/env.js';
loadEnv();

const sdk = fs.readFileSync('node_modules/@flagsmith/flagsmith/index.js');
const html = `<!doctype html><meta charset=utf-8><body><pre id=out>loading</pre><script src="/sdk.js"></script><script>
const flagsmith = (window.index && (window.index.default || window.index.flagsmith)) || window.flagsmith;
flagsmith.init({
  environmentID: ${JSON.stringify(process.env.FLAGSMITH_ENVIRONMENT_KEY)},
  identity: 'spike-user-1', traits: { device: 'mobile' },
  enableAnalytics: true, enableEvents: true, eventProcessorConfig: { flushInterval: 300 },
  onChange: () => {
    document.getElementById('out').textContent = JSON.stringify({
      promo: flagsmith.getValue('promo_banner'), promoOn: flagsmith.hasFeature('promo_banner'),
      sticky: flagsmith.hasFeature('sticky_checkout_bar'), dark: flagsmith.hasFeature('dark_mode') });
    try { flagsmith.trackEvent('purchase_click'); } catch (e) { console.log('trackEvent failed', e.message) }
  },
});
</script>`;
const server = http.createServer((req, res) => {
  if (req.url === '/sdk.js') { res.setHeader('content-type', 'text/javascript'); return res.end(sdk); }
  res.setHeader('content-type', 'text/html'); res.end(html);
}).listen(4599);

const browser = await chromium.launch();
const ctx = await browser.newContext();
const seen: string[] = []; let blocked = 0;
await ctx.route('**/*', async (route) => {
  const u = new URL(route.request().url());
  if (u.hostname === 'localhost') return route.continue();
  seen.push(`${route.request().method()} ${u.host}${u.pathname}`);
  if (/\/v1\/events\/?$/.test(u.pathname) || /\/analytics\/flags\/?$/.test(u.pathname)) {
    blocked++; console.log('  BLOCKED', u.pathname, 'body:', (route.request().postData() || '').slice(0, 200));
    return route.fulfill({ status: 202, contentType: 'application/json', body: '{}' });
  }
  if (/\/api\/v1\/(flags|identities)\/?$/.test(u.pathname)) {
    const real = await route.fetch();
    const json = await real.json();
    const flags = Array.isArray(json) ? json : json.flags;
    console.log('  real response for', u.pathname, '->', flags.map((f: any) => `${f.feature.name}=${f.enabled ? f.feature_state_value : 'off'}`).join(' ').slice(0, 200));
    for (const f of flags) {
      if (f.feature.name === 'promo_banner') { f.enabled = true; f.feature_state_value = 'tall'; }
      if (f.feature.name === 'dark_mode') { f.enabled = true; }
    }
    return route.fulfill({ response: real, json });
  }
  return route.continue();
});
const page = await ctx.newPage();
page.on('console', (m) => console.log('  [page]', m.text()));
await page.goto('http://localhost:4599/');
await page.waitForFunction(() => document.getElementById('out')!.textContent !== 'loading');
console.log('PAGE SAW:', await page.textContent('#out'));
await page.waitForTimeout(2500);
console.log('requests seen:', seen);
console.log('blocked event/analytics calls:', blocked);
await browser.close(); server.close();
