import { servedCombination } from './flags-response.js';
import type { Combination, Discovery, Viewport } from './types.js';

export interface Probe { identity: string; viewport: Viewport; combo: Combination; exposed: boolean }
export interface Exposure { viewport: Viewport; sampled: number; exposed: number; probes: Probe[]; at: string }

export const PROBES_PER_VIEWPORT = 20;
export const probeId = (v: Viewport, i: number) => `flagmatrix-probe-${v}-${i}`;

/**
 * Ask the real Flagsmith Flags API what a sample of identities gets right now, with the same traits the
 * app sends on that viewport. Identities are fixed ("flagmatrix-probe-mobile-1"…), so before/after
 * comparisons use the same people. Read-only for flags; Flagsmith stores the probe identities.
 */
export async function sampleExposure(discovery: Discovery, guilty: Combination, viewport: Viewport, n = PROBES_PER_VIEWPORT): Promise<Exposure> {
  const traits = Object.entries(discovery.traits[viewport] ?? {}).map(([trait_key, trait_value]) => ({ trait_key, trait_value }));
  const probes = await Promise.all(
    Array.from({ length: n }, async (_, i) => {
      const identity = probeId(viewport, i + 1);
      const res = await fetch(discovery.flagsApiBase + 'identities/', {
        method: 'POST',
        headers: { 'X-Environment-Key': discovery.environmentKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: identity, traits }),
      });
      if (!res.ok) throw new Error(`Flags API ${res.status} for ${identity}`);
      const combo = servedCombination(await res.json(), discovery.flags);
      const exposed = Object.entries(guilty).every(([k, v]) => combo[k] === v);
      return { identity, viewport, combo, exposed };
    }),
  );
  return { viewport, sampled: n, exposed: probes.filter((p) => p.exposed).length, probes, at: new Date().toISOString() };
}
