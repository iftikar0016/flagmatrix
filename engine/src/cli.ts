#!/usr/bin/env -S npx tsx
/**
 * flagmatrix scan --url http://127.0.0.1:5173 --flow journeys/demo-shop.json [--out runs/cli] [--viewports desktop,mobile] [--flags a,b]
 * Exits 1 when a cross-flag bug is found, so it can gate CI.
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv } from './env.js';
import { Scanner, describeCombo } from './scan.js';
import type { Journey, Viewport } from './types.js';

loadEnv();
const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
if (args[0] !== 'scan' || !opt('url')) {
  console.log('Usage: flagmatrix scan --url <app url> [--flow journey.json] [--out dir] [--viewports desktop,mobile] [--flags f1,f2] [--contrast] [--json]');
  process.exit(2);
}
const flow = opt('flow');
const journey: Journey = flow ? JSON.parse(fs.readFileSync(flow, 'utf8')) : { name: 'Load the page', steps: [{ goto: '/' }] };
const outDir = path.resolve(opt('out') ?? `runs/cli-${Date.now()}`);
const json = args.includes('--json');
const c = (code: number, s: string) => (process.stdout.isTTY && !json ? `\x1b[${code}m${s}\x1b[0m` : s);

const scanner = new Scanner({
  url: opt('url')!, journey, outDir,
  viewports: opt('viewports')?.split(',') as Viewport[] | undefined,
  flags: opt('flags')?.split(','),
  concurrency: Number(opt('concurrency') ?? 4),
  checks: { contrast: args.includes('--contrast') },
  flagsmithApiKey: process.env.FLAGSMITH_API_KEY || undefined,
  flagsmithApiUrl: process.env.FLAGSMITH_API_URL || undefined,
}, (e) => {
  if (json) return;
  if (e.type === 'status') console.log(c(90, `· ${e.message}`));
  if (e.type === 'discovered') console.log(`${e.discovery.flags.length} flags, ${e.plan.total} combinations → ${e.plan.pairwise} pairwise runs (+${e.plan.singles} singles, baseline) × ${e.plan.viewports.length} viewports`);
  if (e.type === 'run-done') console.log(`  ${e.run.status === 'pass' ? c(32, 'pass') : c(31, e.run.status)}  ${e.run.viewport.padEnd(7)} ${e.run.phase.padEnd(8)} ${e.run.label}${e.run.status === 'fail' ? c(90, ` — ${e.run.newSignals[0]?.message.slice(0, 110)}`) : ''}`);
  if (e.type === 'finding') console.log(c(31, `\n✖ ${e.finding.id}: ${describeCombo(e.finding.guilty)}\n  ${e.finding.summary}\n`));
});

try {
  const result = await scanner.start();
  if (json) console.log(JSON.stringify({ summary: result.summary, findings: result.findings }, null, 2));
  else {
    const s = result.summary;
    console.log(`\n${s.runs} runs in ${(s.durationMs / 1000).toFixed(1)} s · ${s.eventsBlocked} test events blocked (0 sent to Flagsmith) · ${s.findings} cross-flag bug${s.findings === 1 ? '' : 's'}`);
    for (const f of result.findings) console.log(c(31, `  ${f.id} [${f.viewports.join(', ')}] ${describeCombo(f.guilty)}${f.flaky ? ' (flaky)' : ''}`) + `\n     ${f.summary}`);
    const ex = result.experimentReport;
    if (ex) {
      console.log(`\nExperiment metrics vs events the app sends (${ex.events.map((e) => e.name).join(', ') || 'none'}):`);
      for (const m of ex.metrics) {
        console.log(m.status === 'ok' ? c(32, `  ok    “${m.name}” listens for ${m.event}, sent in ${m.firedIn}/${ex.passingRuns} passing runs`)
          : c(33, `  warn  “${m.name}” listens for ${m.event}, which the app never sends.`) + (m.nearMisses.length ? ` It sends ${m.nearMisses.map((n) => `${n.event} (${n.reason})`).join(', ')}.` : ''));
      }
    }
    console.log(c(90, `Report: ${path.join(outDir, 'scan.json')}`));
  }
  process.exitCode = result.findings.length ? 1 : 0;
} catch (e: any) {
  console.error(c(31, `Scan failed: ${e.message}`));
  process.exitCode = 2;
} finally {
  await scanner.close();
}
