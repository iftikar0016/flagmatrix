import type { Browser } from 'playwright';
import { FlagsmithAdmin, mvOptionValue } from './flagsmith-admin.js';
import { CORS, FLAGS_PATH, isEventsCall, labelForValue, matchOption } from './flags-response.js';
import { VIEWPORTS, type Discovery, type FlagDef, type FlagOption, type Viewport } from './types.js';

export const SCAN_IDENTITY = 'flagmatrix-scan';

interface Captured { url: string; method: string; envKey: string; body: any; response: any }

/**
 * Load the app once per viewport with Flagsmith passing through, to learn which flags exist,
 * which endpoint and traits the app uses, and the exact response shape.
 * The identifier is rewritten to a fixed one so discovery never litters Flagsmith with identities.
 */
async function capture(browser: Browser, url: string, viewport: Viewport): Promise<Captured | null> {
  const ctx = await browser.newContext({ viewport: VIEWPORTS[viewport], isMobile: VIEWPORTS[viewport].isMobile, hasTouch: VIEWPORTS[viewport].hasTouch });
  let captured: Captured | null = null;
  await ctx.route('**/*', async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    if (isEventsCall(u)) return route.fulfill({ status: 202, headers: CORS, body: '{}' });
    if (!FLAGS_PATH.test(u.pathname)) return route.continue();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    let body: any = null;
    let postData = req.postData() ?? undefined;
    try {
      body = postData ? JSON.parse(postData) : null;
      if (body?.identifier) {
        body.identifier = SCAN_IDENTITY;
        postData = JSON.stringify(body);
      }
    } catch { /* keep as is */ }
    if (u.searchParams.has('identifier')) u.searchParams.set('identifier', SCAN_IDENTITY);
    const res = await route.fetch({ url: u.toString(), postData });
    const json = await res.json().catch(() => null);
    if (!captured && json) {
      const traits = body?.traits ?? [];
      captured = { url: u.toString(), method: req.method(), envKey: req.headers()['x-environment-key'] ?? '', body: { ...body, traits }, response: json };
    }
    return route.fulfill({ response: res, json });
  });
  const page = await ctx.newPage();
  try {
    await page.goto(url, { waitUntil: 'load', timeout: 30000 });
    const t0 = Date.now();
    while (!captured && Date.now() - t0 < 10000) await page.waitForTimeout(150);
  } finally {
    await ctx.close();
  }
  return captured;
}

export async function discover(browser: Browser, url: string, viewports: Viewport[], adminKey?: string, adminUrl?: string, log: (m: string) => void = () => {}): Promise<Discovery> {
  const caps: Partial<Record<Viewport, Captured>> = {};
  for (const v of viewports) {
    const c = await capture(browser, url, v);
    if (c) caps[v] = c;
  }
  const first = Object.values(caps)[0];
  if (!first) throw new Error(`No Flagsmith flag request seen while loading ${url}. FlagMatrix works with apps that fetch flags in the browser with the Flagsmith SDK.`);
  const base = first.url.replace(/(flags|identities)\/?(\?.*)?$/, '');
  const endpoint = /identities/.test(first.url) ? 'identities' : 'flags';
  log(`Found the Flagsmith SDK calling ${new URL(first.url).host} (${endpoint === 'identities' ? 'identified users' : 'anonymous'})`);

  // Environment defaults = what an anonymous visitor gets. This is the baseline.
  const defRes = await fetch(base + 'flags/', { headers: { 'X-Environment-Key': first.envKey } });
  if (!defRes.ok) throw new Error(`Could not read environment defaults from the Flags API (${defRes.status}).`);
  const defaults: any[] = await defRes.json();

  // Variant values seen for real identities (helps when there is no Management API key).
  const seen = new Map<string, Set<string>>();
  for (const c of Object.values(caps)) {
    for (const f of (Array.isArray(c!.response) ? c!.response : c!.response.flags ?? [])) {
      if (!f.enabled) continue;
      if (!seen.has(f.feature.name)) seen.set(f.feature.name, new Set());
      seen.get(f.feature.name)!.add(JSON.stringify(f.feature_state_value));
    }
  }

  let admin: FlagsmithAdmin | null = null;
  let projectId: number | null = null;
  const descriptions = new Map<string, string | null>();
  if (adminKey) {
    try {
      admin = new FlagsmithAdmin(adminKey, adminUrl);
      projectId = (await admin.environment(first.envKey)).project;
      for (const f of await admin.features(projectId)) descriptions.set(f.name, f.description ?? null);
      log('Management API key accepted: reading variants');
    } catch (e: any) {
      log(`Management API key not usable (${e.message}); scanning on/off only`);
      admin = null;
    }
  }

  const flags: FlagDef[] = [];
  for (const f of defaults) {
    const name: string = f.feature.name;
    const isMv = f.feature.type === 'MULTIVARIATE';
    const control = f.feature_state_value;
    const options: FlagOption[] = [];
    let kind: FlagDef['kind'] = 'boolean';
    if (isMv) {
      kind = 'multivariate';
      const controlLabel = labelForValue(control);
      options.push({ id: 'off', enabled: false, value: control });
      options.push({ id: controlLabel, enabled: true, value: control });
      if (admin && projectId) {
        for (const o of await admin.mvOptions(projectId, f.feature.id)) {
          const v = mvOptionValue(o);
          let id = o.key || labelForValue(v, `variant_${o.id}`);
          if (options.some((x) => x.id === id)) id = `${id}_${o.id}`;
          options.push({ id, enabled: true, value: v, mvOptionId: o.id });
        }
      } else {
        for (const raw of seen.get(name) ?? []) {
          const v = JSON.parse(raw);
          if (options.some((o) => o.enabled && JSON.stringify(o.value) === raw)) continue;
          options.push({ id: labelForValue(v, `variant_${options.length}`), enabled: true, value: v });
        }
      }
    } else {
      if (control != null && typeof control === 'string' && /^\s*[{[]/.test(control)) kind = 'config';
      options.push({ id: 'off', enabled: false, value: control }, { id: 'on', enabled: true, value: control });
    }
    const def: FlagDef = { name, featureId: f.feature.id, kind, options, baseline: 'off', description: descriptions.get(name) ?? null };
    def.baseline = matchOption(def, f.enabled, control)?.id ?? (f.enabled ? options[1].id : 'off');
    flags.push(def);
  }

  const traits: Discovery['traits'] = {};
  for (const [v, c] of Object.entries(caps)) {
    traits[v as Viewport] = Object.fromEntries((c!.body?.traits ?? []).map((t: any) => [t.trait_key, t.trait_value]));
  }
  const identifies = endpoint === 'identities';
  return { flags, environmentKey: first.envKey, flagsApiBase: base, endpoint, traits, identifies, template: first.response };
}
