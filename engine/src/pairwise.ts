import type { Combination } from './types.js';

/**
 * Greedy pairwise (2-way covering array) generator, AETG style.
 * Returns the smallest set of rows we can find quickly in which every pair of values of every two
 * flags appears together at least once. Deterministic (seeded) so a scan is reproducible.
 */
export function pairwise(params: Record<string, string[]>, seed = 7, candidates = 40): Combination[] {
  const names = Object.keys(params);
  const rand = mulberry32(seed);
  const key = (a: number, va: string, b: number, vb: string) => (a < b ? `${a}=${va}|${b}=${vb}` : `${b}=${vb}|${a}=${va}`);

  const uncovered = new Set<string>();
  for (let a = 0; a < names.length; a++)
    for (let b = a + 1; b < names.length; b++)
      for (const va of params[names[a]]) for (const vb of params[names[b]]) uncovered.add(key(a, va, b, vb));

  const rows: Combination[] = [];
  if (names.length === 1) return params[names[0]].map((v) => ({ [names[0]]: v }));

  while (uncovered.size > 0) {
    let best: string[] | null = null;
    let bestGain = -1;
    const firstPair = [...uncovered][Math.floor(rand() * uncovered.size)];
    for (let c = 0; c < candidates; c++) {
      const row: (string | null)[] = names.map(() => null);
      // seed the row with one uncovered pair so every row makes progress
      const [pa, pb] = firstPair.split('|').map((s) => s.split('='));
      row[+pa[0]] = pa[1];
      row[+pb[0]] = pb[1];
      const order = names.map((_, i) => i).filter((i) => row[i] === null).sort(() => rand() - 0.5);
      for (const i of order) {
        let bestV = params[names[i]][0];
        let bestScore = -1;
        for (const v of [...params[names[i]]].sort(() => rand() - 0.5)) {
          let score = 0;
          for (let j = 0; j < names.length; j++) if (j !== i && row[j] !== null && uncovered.has(key(i, v, j, row[j]!))) score++;
          if (score > bestScore) { bestScore = score; bestV = v; }
        }
        row[i] = bestV;
      }
      let gain = 0;
      for (let a = 0; a < names.length; a++) for (let b = a + 1; b < names.length; b++) if (uncovered.has(key(a, row[a]!, b, row[b]!))) gain++;
      if (gain > bestGain) { bestGain = gain; best = row as string[]; }
    }
    for (let a = 0; a < names.length; a++) for (let b = a + 1; b < names.length; b++) uncovered.delete(key(a, best![a], b, best![b]));
    rows.push(Object.fromEntries(names.map((n, i) => [n, best![i]])));
  }
  return rows;
}

function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const totalCombinations = (params: Record<string, string[]>) => Object.values(params).reduce((n, v) => n * v.length, 1);
