import type { FlagsmithAdmin } from './flagsmith-admin.js';
import { stepLabel } from './runner.js';
import type { ExperimentReport, Journey, MetricCheck, RunResult } from './types.js';

/**
 * Experiment check: does every Flagsmith experiment metric listen for an event the app actually sends?
 * Event names are case-sensitive and a mismatch fails silently: the metric just stays at zero.
 * FlagMatrix already blocks (and so sees) every event the app tries to send during the journey.
 */
export async function experimentCheck(admin: FlagsmithAdmin, envKey: string, runs: RunResult[], journey: Journey): Promise<ExperimentReport> {
  const passing = runs.filter((r) => r.status === 'pass' && !r.live && r.phase !== 'isolate');
  const byName = new Map<string, { runs: Set<string>; step: number }>();
  for (const r of passing) for (const e of r.eventsSeen ?? []) {
    if (!byName.has(e.name)) byName.set(e.name, { runs: new Set(), step: e.step });
    byName.get(e.name)!.runs.add(r.id);
  }
  const events = [...byName.entries()].map(([name, v]) => ({
    name, runs: v.runs.size, stepLabel: v.step >= 0 && journey.steps[v.step] ? stepLabel(journey.steps[v.step]) : null,
  }));

  const rawMetrics: any = await admin.request('GET', `environments/${envKey}/experiment-metrics/?page_size=100`);
  const metricList: any[] = Array.isArray(rawMetrics) ? rawMetrics : rawMetrics?.results ?? [];
  let experiments: ExperimentReport['experiments'] = [];
  try {
    const rawExp: any = await admin.request('GET', `environments/${envKey}/experiments/?page_size=100`);
    experiments = (Array.isArray(rawExp) ? rawExp : rawExp?.results ?? []).map((x: any) => ({
      id: x.id, name: x.name, status: x.status,
      metricNames: (x.metrics ?? []).map((m: any) => m.metric?.name ?? m.name ?? String(m.metric ?? '')),
    }));
  } catch { /* experiments optional */ }

  const metrics: MetricCheck[] = metricList.map((m) => {
    const event: string = m.definition?.event ?? m.event ?? '';
    const fired = byName.get(event)?.runs.size ?? 0;
    const nearMisses: MetricCheck['nearMisses'] = [];
    if (!fired) {
      for (const e of events) {
        if (e.name.toLowerCase() === event.toLowerCase()) nearMisses.push({ event: e.name, reason: 'same name, different case' });
        else if (norm(e.name) === norm(event)) nearMisses.push({ event: e.name, reason: 'same words, different separators' });
        else if (similar(e.name, event)) nearMisses.push({ event: e.name, reason: 'similar name' });
        else nearMisses.push({ event: e.name, reason: e.stepLabel ? `sent at “${e.stepLabel}”` : 'sent during the journey' });
      }
    }
    return { id: m.id, name: m.name, event, firedIn: fired, status: fired ? 'ok' : 'never-fired', nearMisses };
  });
  return { metrics, events, passingRuns: passing.length, experiments };
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
function similar(a: string, b: string) {
  const ta = new Set(a.toLowerCase().split(/[^a-z0-9]+/));
  return b.toLowerCase().split(/[^a-z0-9]+/).some((t) => t.length > 3 && ta.has(t));
}
