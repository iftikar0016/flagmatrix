import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser } from 'playwright';
import { discover } from './discover.js';
import { experimentCheck } from './experiments.js';
import { FlagsmithAdmin } from './flagsmith-admin.js';
import { pairwise, totalCombinations } from './pairwise.js';
import { ensureDir, runOne, type RunContext } from './runner.js';
import type { Combination, Discovery, ExperimentReport, FlagDef, Finding, RunResult, RunSpec, ScanConfig, ScanEvent, ScanSummary, Viewport } from './types.js';

export interface ScanResult {
  id: string;
  config: Omit<ScanConfig, 'flagsmithApiKey'>;
  discovery: Discovery;
  flags: FlagDef[];
  runs: RunResult[];
  findings: Finding[];
  experimentReport: ExperimentReport | null;
  summary: ScanSummary;
  startedAt: string;
}

const MAX_FLAGS = 8;
export const comboKey = (c: Combination) => Object.keys(c).sort().map((k) => `${k}=${c[k]}`).join('&');
export const baselineCombo = (flags: FlagDef[]): Combination => Object.fromEntries(flags.map((f) => [f.name, f.baseline]));
const diff = (c: Combination, base: Combination) => Object.keys(c).filter((k) => c[k] !== base[k]);
const contains = (c: Combination, sub: Combination) => Object.entries(sub).every(([k, v]) => c[k] === v);
/** What kind of failure this is, so two failures can be compared: same crash, or same blocked step. */
export function signature(r: RunResult): string {
  const err = r.newSignals.find((s) => s.kind === 'pageerror');
  if (err) return err.key;
  if (r.failedStep !== null) return `step:${r.failedStep}`;
  return r.newSignals[0]?.key ?? 'none';
}
export const describeCombo = (c: Combination) => Object.entries(c).map(([k, v]) => `${k}=${v}`).join(', ');

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

export class Scanner {
  readonly id: string;
  readonly runs: RunResult[] = [];
  readonly findings: Finding[] = [];
  experimentReport: ExperimentReport | null = null;
  discovery!: Discovery;
  flags!: FlagDef[];
  private browser!: Browser;
  private rc!: RunContext;
  private counter = 0;
  private started = Date.now();
  private shotsDir: string;

  constructor(private cfg: ScanConfig, private emit: (e: ScanEvent) => void = () => {}, id?: string) {
    this.id = id ?? new Date().toISOString().replace(/[:.]/g, '-');
    this.shotsDir = path.join(cfg.outDir, 'shots');
  }

  get viewports(): Viewport[] {
    return this.cfg.viewports ?? ['desktop', 'mobile'];
  }

  private status(message: string) {
    this.emit({ type: 'status', message });
  }

  private spec(phase: RunSpec['phase'], viewport: Viewport, combo: Combination, label: string, live?: RunSpec['live']): RunSpec {
    return { id: `${phase}-${viewport}-${++this.counter}`, phase, viewport, combo, label, live };
  }

  async run(spec: RunSpec): Promise<RunResult> {
    this.emit({ type: 'run-start', run: spec });
    let r: RunResult;
    try {
      r = await runOne(this.rc, spec);
    } catch (e: any) {
      r = { ...spec, status: 'error', newSignals: [], signals: [{ key: 'error', kind: 'step', message: e.message }], failedStep: null, failedStepLabel: null, blocker: null, shots: [], shot: null, shotStep: null, durationMs: 0, eventsBlocked: 0 };
    }
    this.runs.push(r);
    this.emit({ type: 'run-done', run: r });
    return r;
  }

  async start(): Promise<ScanResult> {
    ensureDir(this.shotsDir);
    this.browser = await chromium.launch();
    try {
      this.status(`Opening ${this.cfg.url}`);
      this.discovery = await discover(this.browser, this.cfg.url, this.viewports, this.cfg.flagsmithApiKey, this.cfg.flagsmithApiUrl, (m) => this.status(m));
      let flags = this.discovery.flags;
      if (this.cfg.flags?.length) flags = flags.filter((f) => this.cfg.flags!.includes(f.name));
      this.flags = flags.slice(0, MAX_FLAGS);
      this.rc = { browser: this.browser, url: this.cfg.url, journey: this.cfg.journey, discovery: { ...this.discovery, flags: this.discovery.flags }, shotsDir: this.shotsDir, baselineKeys: {}, checks: this.cfg.checks };

      const base = baselineCombo(this.flags);
      const params = Object.fromEntries(this.flags.map((f) => [f.name, f.options.map((o) => o.id)]));
      const pw = pairwise(params);
      const singles: Combination[] = [];
      for (const f of this.flags) for (const o of f.options) if (o.id !== f.baseline) singles.push({ ...base, [f.name]: o.id });
      const seen = new Set([comboKey(base), ...singles.map(comboKey)]);
      const pwRows = pw.filter((c) => !seen.has(comboKey(c)));
      this.emit({
        type: 'discovered',
        discovery: this.discovery,
        plan: { total: totalCombinations(params), pairwise: pw.length, singles: singles.length, runs: (1 + singles.length + pwRows.length) * this.viewports.length, viewports: this.viewports },
      });

      // 1. Baseline: the environment as an anonymous visitor gets it. It must pass.
      this.status('Running the baseline');
      const baselines = await Promise.all(this.viewports.map((v) => this.run(this.spec('baseline', v, base, 'Baseline: current environment'))));
      for (const b of baselines) {
        const hard = b.signals.filter((s) => s.kind === 'step' || s.kind === 'pageerror' || s.kind === 'blank');
        if (hard.length) throw new Error(`The baseline fails on ${b.viewport}: ${hard[0].message}. Fix the journey or the app first.`);
        this.rc.baselineKeys![b.viewport] = new Set(b.signals.map((s) => s.key));
        b.status = 'pass';
        b.newSignals = [];
      }

      // 2. Singles and 3. pairwise, interleaved by viewport.
      this.status(`Running ${singles.length} single-flag changes and ${pwRows.length} pairwise combinations per viewport`);
      const specs: RunSpec[] = [];
      for (const v of this.viewports) {
        for (const c of singles) {
          const f = diff(c, base)[0];
          specs.push(this.spec('single', v, c, `${f}=${c[f]} alone`));
        }
        for (const c of pwRows) specs.push(this.spec('pairwise', v, c, `Pairwise: ${diff(c, base).length} flags changed`));
      }
      await pool(specs, this.cfg.concurrency ?? 4, (s) => this.run(s));

      // 4. Isolate the guilty values for each failure.
      const failures = this.runs.filter((r) => r.status === 'fail' && (r.phase === 'pairwise' || r.phase === 'single'));
      failures.sort((a, b) => diff(a.combo, base).length - diff(b.combo, base).length);
      for (const f of failures) await this.explain(f, base);

      // 5. Experiment check (needs the Management API key to read metrics).
      if (this.cfg.flagsmithApiKey) {
        try {
          this.status('Checking experiment metrics against the events the app sends');
          const admin = new FlagsmithAdmin(this.cfg.flagsmithApiKey, this.cfg.flagsmithApiUrl);
          this.experimentReport = await experimentCheck(admin, this.discovery.environmentKey, this.runs, this.cfg.journey);
          this.emit({ type: 'experiment-check', report: this.experimentReport });
        } catch (e: any) {
          this.status(`Experiment check skipped: ${e.message.slice(0, 120)}`);
        }
      }

      const summary = this.summary(params, pw.length);
      this.emit({ type: 'done', summary });
      const result = this.result(summary);
      fs.writeFileSync(path.join(this.cfg.outDir, 'scan.json'), JSON.stringify(result, null, 1));
      return result;
    } finally {
      // the browser stays open for re-runs requested by the agent; close() releases it
    }
  }

  async close() {
    await this.browser?.close().catch(() => {});
  }

  /** Expose a run for the agent and the live re-check, reusing this scan's browser and discovery. */
  async rerun(combo: Combination, viewport: Viewport, label: string, phase: RunSpec['phase'] = 'confirm', live?: RunSpec['live']) {
    return this.run(this.spec(phase, viewport, { ...baselineCombo(this.flags), ...combo }, label, live));
  }

  private async explain(fail: RunResult, base: Combination) {
    const sig = signature(fail);
    const known = this.findings.find((x) => contains(fail.combo, x.guilty) && x.signature === sig);
    if (known) {
      if (!known.viewports.includes(fail.viewport)) known.viewports.push(fail.viewport);
      return;
    }
    const sameFailure = (r: RunResult) => r.status === 'fail' && signature(r) === sig;
    this.status(`Isolating the cause of a failure on ${fail.viewport}: ${describeCombo(Object.fromEntries(diff(fail.combo, base).map((k) => [k, fail.combo[k]])))}`);

    let current = { ...fail.combo };
    const isolationRunIds: string[] = [];
    for (const flag of diff(fail.combo, base)) {
      const trial = { ...current, [flag]: base[flag] };
      const r = await this.run(this.spec('isolate', fail.viewport, trial, `Reset ${flag} to ${base[flag]}`));
      isolationRunIds.push(r.id);
      if (sameFailure(r)) current = trial; // still broken without this flag: it is not part of the cause
    }
    const guilty = Object.fromEntries(diff(current, base).map((k) => [k, current[k]]));
    if (!Object.keys(guilty).length) return;

    const [confirm, again] = await Promise.all([
      this.run(this.spec('confirm', fail.viewport, current, `Confirm: only ${describeCombo(guilty)}`)),
      this.run(this.spec('confirm', fail.viewport, fail.combo, 'Repeat the original failure')),
    ]);
    const flaky = !sameFailure(confirm) || !sameFailure(again);

    const dup = this.findings.find((x) => comboKey(x.guilty) === comboKey(guilty) && x.signature === sig);
    if (dup) {
      if (!dup.viewports.includes(fail.viewport)) dup.viewports.push(fail.viewport);
      return;
    }
    const aloneOk: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(guilty)) {
      const single = this.runs.find((r) => r.phase === 'single' && r.viewport === fail.viewport && r.combo[k] === v && diff(r.combo, base).length === 1);
      aloneOk[`${k}=${v}`] = single ? single.status === 'pass' : false;
    }
    const failRun = sameFailure(confirm) ? confirm : fail;
    const baselineRun = this.runs.find((r) => r.phase === 'baseline' && r.viewport === fail.viewport)!;
    const finding: Finding = {
      id: `F${this.findings.length + 1}`,
      guilty,
      viewports: [fail.viewport],
      signalKind: failRun.newSignals.find((s) => s.kind === 'pageerror')?.kind ?? failRun.newSignals[0]?.kind ?? 'step',
      signature: sig,
      summary: summarise(failRun, guilty),
      failRunId: failRun.id,
      baselineRunId: baselineRun.id,
      confirmRunId: confirm.id,
      isolationRunIds: [...isolationRunIds, confirm.id, again.id],
      flaky,
      aloneOk,
    };
    // Other viewports: does the same pair fail there too?
    for (const v of this.viewports) {
      if (v === fail.viewport) continue;
      const other = this.runs.find((r) => r.viewport === v && r.status === 'fail' && contains(r.combo, guilty) && signature(r) === sig);
      if (other) finding.viewports.push(v);
    }
    if (finding.viewports.length > 1) finding.summary = finding.summary.replace(/^On (mobile|desktop)/, 'On desktop and mobile');
    this.findings.push(finding);
    this.emit({ type: 'finding', finding });
  }

  private summary(params: Record<string, string[]>, pairwiseRuns: number): ScanSummary {
    return {
      runs: this.runs.length,
      failed: this.runs.filter((r) => r.status === 'fail').length,
      findings: this.findings.length,
      eventsBlocked: this.runs.reduce((n, r) => n + r.eventsBlocked, 0),
      durationMs: Date.now() - this.started,
      totalCombinations: totalCombinations(params),
      pairwiseRuns,
    };
  }

  result(summary?: ScanSummary): ScanResult {
    const { flagsmithApiKey: _k, ...config } = this.cfg;
    return {
      id: this.id,
      config,
      discovery: this.discovery,
      flags: this.flags,
      runs: this.runs,
      findings: this.findings,
      experimentReport: this.experimentReport,
      summary: summary ?? this.summary(Object.fromEntries(this.flags.map((f) => [f.name, f.options.map((o) => o.id)])), 0),
      startedAt: new Date(this.started).toISOString(),
    };
  }
}

function summarise(run: RunResult, guilty: Combination): string {
  const pair = Object.entries(guilty).map(([k, v]) => `${k}=${v}`).join(' + ');
  const where = run.viewport === 'mobile' ? 'On mobile' : 'On desktop';
  if (run.blocker?.blocker) return `${where}, ${run.blocker.blocker} covers ${run.blocker.target} when ${pair}.`;
  const err = run.newSignals.find((s) => s.kind === 'pageerror');
  const blank = run.newSignals.some((s) => s.kind === 'blank');
  if (err) return `${where}, the page throws “${err.message.slice(0, 90)}”${blank ? ' and goes blank' : ''} at “${run.failedStepLabel ?? 'load'}” when ${pair}.`;
  const http = run.newSignals.find((s) => s.kind === 'http');
  if (http) return `${where}, ${http.message} when ${pair}.`;
  const low = run.newSignals.find((s) => s.kind === 'contrast');
  if (low) return `${where}, new low-contrast text appears when ${pair}: ${low.message}.`;
  if (run.newSignals.some((s) => s.kind === 'hscroll')) return `${where}, the page scrolls sideways when ${pair}.`;
  return `${where}, ${run.newSignals[0]?.message ?? 'the journey fails'} when ${pair}.`;
}
