import type { Box, Finding, RunResult, ScanState } from './store';
import { VP } from './components/Shot';

/** "claude-sonnet-5-5" → "Claude Sonnet 5.5". Unknown ids are returned unchanged. */
export function prettyModel(id?: string | null): string {
  if (!id) return '';
  const m = id.match(/^claude-([a-z]+)-(\d+)(?:-(\d+))?/);
  if (!m) return id;
  return `Claude ${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] && m[3].length <= 2 ? `.${m[3]}` : ''}`;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A one-line title for a finding, built from what the browser saw. */
export function headline(f: Finding, fail?: RunResult): string {
  if (fail?.blocker?.blocker) return `${cap(fail.blocker.blocker)} covers ${fail.blocker.target}`;
  const step = fail?.failedStepLabel ? ` at “${fail.failedStepLabel.replace(/^Click “(.+)”$/, '$1')}”` : '';
  switch (f.signalKind) {
    case 'pageerror': return fail?.newSignals.some((s) => s.kind === 'blank') ? `The page crashes and goes blank${step}` : `The page throws an error${step}`;
    case 'blank': return `The page goes blank${step}`;
    case 'step': return `The journey gets stuck${step}`;
    case 'hscroll': return 'The page scrolls sideways';
    case 'contrast': return 'Text becomes hard to read';
    case 'http': return `A request fails${step}`;
    default: return f.summary;
  }
}

export const kindLabel = (k: Finding['signalKind']) =>
  ({ pageerror: 'crash', step: 'blocked step', blank: 'blank page', hscroll: 'sideways scroll', contrast: 'contrast', http: 'failed request' })[k] ?? k;

export const viewportsText = (vs: string[]) => (vs.length > 1 ? 'desktop and mobile' : vs[0]);

/** The screenshot of `run` taken at `step` (or the closest earlier one). */
export function shotAt(run: RunResult, step: number | null): string | null {
  if (step === null) return run.shot;
  return run.shots.find((s) => s.step === step)?.file
    ?? [...run.shots].filter((s) => s.step <= step).sort((a, b) => b.step - a.step)[0]?.file
    ?? run.shot;
}

/** A crop of the viewport around the bug, with a fixed aspect ratio, clamped to the screenshot. */
export function bugRegion(run: RunResult, aspect: number): Box | null {
  const vp = VP[run.viewport];
  const boxes = [run.blocker?.blockerBox, run.blocker?.targetBox].filter(Boolean) as Box[];
  if (!boxes.length) return null;
  const x1 = Math.min(...boxes.map((b) => b.x)), y1 = Math.min(...boxes.map((b) => b.y));
  const x2 = Math.max(...boxes.map((b) => b.x + b.width)), y2 = Math.max(...boxes.map((b) => b.y + b.height));
  const pad = run.viewport === 'mobile' ? 28 : 60;
  let w = x2 - x1 + pad * 2, h = y2 - y1 + pad * 2;
  if (w / h > aspect) h = w / aspect; else w = h * aspect;
  w = Math.min(w, vp.w); h = Math.min(h, vp.h);
  if (w / h > aspect) w = h * aspect; else h = w / aspect;
  const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
  const x = Math.max(0, Math.min(vp.w - w, cx - w / 2));
  const y = Math.max(0, Math.min(vp.h - h, cy - h / 2));
  return { x, y, width: w, height: h };
}

/** One status vocabulary for a finding, used by every badge in the Studio. */
export function findingStatus(scan: ScanState, f: Finding): { cls: 'pass' | 'warn' | 'run' | 'fail' | 'plain'; short: string; long: string } {
  const p = latestProposal(scan, f.id);
  const agent = scan.agent[f.id];
  switch (p?.status) {
    case 'verified': return { cls: 'pass', short: 'fixed', long: 'Fixed · verified live' };
    case 'proposed': return { cls: 'warn', short: 'needs approval', long: 'Fix needs your approval' };
    case 'applying': return { cls: 'run', short: 'applying', long: 'Applying in Flagsmith' };
    case 'rechecking': return { cls: 'run', short: 're-checking', long: 'Re-checking live' };
    case 'undoing': return { cls: 'run', short: 'undoing', long: 'Undoing the change' };
    case 'not_fixed': return { cls: 'fail', short: 'not fixed', long: 'Applied, still failing' };
    case 'failed': return { cls: 'fail', short: 'apply failed', long: 'Apply failed' };
  }
  if (agent?.state === 'running') return { cls: 'run', short: 'investigating', long: `${prettyModel(agent.model) || 'Agent'} investigating` };
  if (agent?.state === 'failed') return { cls: 'fail', short: 'agent stopped', long: 'Investigation stopped' };
  if (p?.status === 'undone') return { cls: 'plain', short: 'undone', long: 'Fix undone' };
  if (p?.status === 'dismissed') return { cls: 'plain', short: 'dismissed', long: 'Fix dismissed' };
  return { cls: 'fail', short: 'open', long: 'Open' };
}

export const latestProposal = (scan: ScanState, fid: string) =>
  Object.values(scan.proposals).filter((p) => p.findingId === fid).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

/** The single-flag run for one guilty value on a viewport. */
export function singleRun(scan: ScanState, viewport: string, flag: string, value: string) {
  const flags = scan.discovery?.flags ?? [];
  return scan.runs.find((r) => r.phase === 'single' && r.viewport === viewport && r.combo[flag] === value
    && Object.entries(r.combo).every(([k, v]) => k === flag || flags.find((f) => f.name === k)?.baseline === v));
}
