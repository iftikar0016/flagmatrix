import type { Combination, FlagDef, FlagOption } from './types.js';

/** Matches the Flags API calls the browser SDK makes, on any host (cloud, edge or self-hosted). */
export const FLAGS_PATH = /\/api\/v1\/(flags|identities)\/?$/;
/** Event and analytics calls: blocked during every FlagMatrix run so test sessions never reach experiment data. */
export const isEventsCall = (url: URL) => /\/v1\/events\/?$/.test(url.pathname) || /\/analytics\/flags\/?$/.test(url.pathname) || /^events\./.test(url.hostname);

export const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
};

const flagList = (json: any): any[] => (Array.isArray(json) ? json : json?.flags ?? []);

/** Build the response the app will receive: the real response's exact shape, with this combination's values. */
export function forcedResponse(template: any, defs: FlagDef[], combo: Combination, identifier?: string): any {
  const json = structuredClone(template);
  const byName = new Map(defs.map((d) => [d.name, d]));
  for (const f of flagList(json)) {
    const def = byName.get(f.feature?.name);
    if (!def) continue;
    const opt = def.options.find((o) => o.id === (combo[def.name] ?? def.baseline)) ?? def.options.find((o) => o.id === def.baseline)!;
    f.enabled = opt.enabled;
    f.feature_state_value = opt.enabled ? opt.value : opt.value ?? null;
    if ('variant' in f) f.variant = opt.mvOptionId ? opt.id : 'control';
    if ('reason' in f) f.reason = 'STATIC';
  }
  if (!Array.isArray(json) && identifier) json.identifier = identifier;
  return json;
}

/** Read which option each flag resolved to in a real Flagsmith response. */
export function servedCombination(json: any, defs: FlagDef[]): Combination {
  const out: Combination = {};
  const byName = new Map(defs.map((d) => [d.name, d]));
  for (const f of flagList(json)) {
    const def = byName.get(f.feature?.name);
    if (!def) continue;
    out[def.name] = matchOption(def, f.enabled, f.feature_state_value)?.id ?? (f.enabled ? 'on' : 'off');
  }
  return out;
}

export function matchOption(def: FlagDef, enabled: boolean, value: unknown): FlagOption | undefined {
  if (!enabled) return def.options.find((o) => !o.enabled);
  const on = def.options.filter((o) => o.enabled);
  return on.find((o) => sameValue(o.value, value)) ?? (on.length === 1 ? on[0] : undefined);
}

function sameValue(a: unknown, b: unknown) {
  if (a === b) return true;
  if (a == null || b == null) return a == b;
  if (String(a) === String(b)) return true;
  try {
    return JSON.stringify(JSON.parse(String(a))) === JSON.stringify(JSON.parse(String(b)));
  } catch {
    return false;
  }
}

/** A short human label for a multivariate control value: "short", or "standard" for {"mode":"standard",…}. */
export function labelForValue(value: unknown, fallback = 'control'): string {
  if (value == null) return fallback;
  const s = String(value);
  if (s.length <= 16 && /^[\w .-]+$/.test(s)) return s.trim().replace(/\s+/g, '_');
  try {
    const o = JSON.parse(s);
    for (const k of ['mode', 'variant', 'name', 'key', 'type', 'id']) if (typeof o?.[k] === 'string' && o[k].length <= 20) return o[k];
  } catch {
    /* not JSON */
  }
  return fallback;
}

export function describeOption(def: FlagDef | undefined, id: string) {
  if (!def) return id;
  return `${def.name}=${id}`;
}
