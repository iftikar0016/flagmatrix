import { useMemo, useState } from 'react';
import { changedFlags, shotUrl, type Finding, type RunResult, type RunSpec, type ScanState } from '../store';
import { RunDrawer } from './RunDrawer';
import { usedRules } from './Findings';
import { Matrix, scannedFlags } from './Matrix';
import { ShotView } from './Shot';
import { bugRegion, findingStatus, headline, kindLabel, latestProposal, viewportsText } from '../lib';

const PHASES: { key: string; title: string; hint: string; match: (p: string) => boolean }[] = [
  { key: 'baseline', title: 'Baseline', hint: 'Today’s flags, as an anonymous visitor gets them.', match: (p) => p === 'baseline' },
  { key: 'single', title: 'Each flag alone', hint: 'Every flag value changed on its own.', match: (p) => p === 'single' },
  { key: 'pairwise', title: 'Pairwise', hint: 'The fewest runs in which every pair of values meets.', match: (p) => p === 'pairwise' },
  { key: 'isolate', title: 'Isolate', hint: 'Flags put back one at a time until only the guilty pair is left.', match: (p) => p === 'isolate' || p === 'confirm' },
  { key: 'live', title: 'Live Flagsmith', hint: 'Real flags for sample users, no mocking.', match: (p) => p === 'live' },
];

type StepState = 'todo' | 'now' | 'done';

export function ScanView({ scan, onFindings }: { scan: ScanState; onFindings: (id?: string) => void }) {
  const [open, setOpen] = useState<RunResult | null>(null);
  const [detailed, setDetailed] = useState(false);
  const running = Object.values(scan.running);
  const done = scan.runs.length;
  const failed = scan.runs.filter((r) => r.status === 'fail').length;
  const extra = scan.runs.filter((r) => ['isolate', 'confirm', 'live'].includes(r.phase)).length + running.filter((r) => ['isolate', 'confirm', 'live'].includes(r.phase)).length;
  const planned = (scan.plan?.runs ?? 0) + extra;
  const blocked = scan.runs.reduce((n, r) => n + r.eventsBlocked, 0);
  const last = scan.status[scan.status.length - 1];
  const flags = scannedFlags(scan);
  const nv = scan.plan?.viewports.length ?? 2;

  const byPhase = useMemo(() => {
    const all: (RunResult | RunSpec)[] = [...scan.runs, ...running];
    return PHASES.map((ph) => ({ ...ph, items: all.filter((r) => ph.match(r.phase)) })).filter((p) => p.items.length);
  }, [scan.runs, running]);

  // The story of the scan, as five steps.
  const count = (m: (p: string) => boolean) => scan.runs.filter((r) => m(r.phase)).length;
  const active = (m: (p: string) => boolean) => running.some((r) => m(r.phase));
  const plannedSingles = (scan.plan?.singles ?? 0) * nv;
  const plannedPairwise = Math.max(0, (scan.plan?.runs ?? 0) - nv - plannedSingles);
  const agentStates = scan.findings.map((f) => scan.agent[f.id]?.state);
  const agentDone = scan.findings.length > 0 && scan.findings.every((f) => latestProposal(scan, f.id) || scan.agent[f.id]?.state === 'failed');
  const proposals = scan.findings.map((f) => latestProposal(scan, f.id)?.status);
  const nFixed = proposals.filter((s) => s === 'verified').length;
  const nWaiting = proposals.filter((s) => s === 'proposed').length;
  const agentDetail = nFixed || nWaiting
    ? [nFixed && `${nFixed} fixed`, nWaiting && `${nWaiting} need${nWaiting === 1 ? 's' : ''} approval`].filter(Boolean).join(' · ')
    : agentDone ? 'fixes proposed' : '';
  const scanning = !scan.summary && !scan.error;
  const now = (x: boolean): StepState => (x && scanning ? 'now' : 'todo');
  const steps: { title: string; detail: string; state: StepState }[] = [
    { title: 'Baseline', detail: `${count((p) => p === 'baseline')}/${nv}`, state: count((p) => p === 'baseline') >= nv ? 'done' : now(!!scan.plan) },
    { title: 'Each flag alone', detail: `${count((p) => p === 'single')}/${plannedSingles || '–'}`, state: plannedSingles && count((p) => p === 'single') >= plannedSingles ? 'done' : now(active((p) => p === 'single')) },
    { title: 'Pairwise', detail: `${count((p) => p === 'pairwise')}/${plannedPairwise || '–'}`, state: plannedPairwise && count((p) => p === 'pairwise') >= plannedPairwise ? 'done' : now(active((p) => p === 'pairwise')) },
    { title: 'Isolate', detail: scan.findings.length ? `${scan.findings.length} pair${scan.findings.length > 1 ? 's' : ''} found` : scan.summary ? 'nothing to isolate' : `${count((p) => p === 'isolate' || p === 'confirm')} runs`, state: scan.summary ? 'done' : now(active((p) => p === 'isolate' || p === 'confirm')) },
    { title: 'Agent', detail: agentDetail || (agentStates.includes('running') ? 'investigating' : scan.summary && !scan.findings.length ? 'nothing to fix' : 'waits for findings'), state: agentDone || (scan.summary && !scan.findings.length) ? 'done' : agentStates.includes('running') ? 'now' : 'todo' },
  ];

  const host = scan.discovery ? new URL(scan.discovery.flagsApiBase).host : null;

  if (scan.error && !scan.plan) {
    return (
      <main className="page scan">
        <div className="stopped">
          <div className="eyebrow-line"><span className="live-dot bad" />Stopped</div>
          <h1 className="hero-num">The scan could not run.</h1>
          <div className="err">{scan.error}</div>
          <a className="btn btn-primary" href="#/">Start a new scan</a>
        </div>
      </main>
    );
  }

  return (
    <main className="page scan">
      <section className="scan-hero">
        <div className="grow">
          <div className="eyebrow-line">
            <span className={`live-dot ${scanning ? 'on' : scan.error ? 'bad' : 'done'}`} />
            {scanning ? 'Scanning' : scan.error ? 'Stopped' : 'Scan complete'}
            {host && <><span className="sep">·</span><span className="mono">flags from {host}</span></>}
          </div>
          {scan.plan ? (
            <h1 className="hero-num">
              <span className="big">{scan.plan.total}</span> combinations of {flags.length} flags.
              <br />
              <span className="accent-text"><span className="big">{scan.plan.pairwise}</span> runs</span> <span className="muted-strong">cover every pair.</span>
            </h1>
          ) : (
            <h1 className="hero-num"><span className="muted-strong">Opening the app and reading its flags…</span></h1>
          )}
        </div>
        <div className="kpis">
          <Kpi v={done} sub={planned ? `/ ${planned}` : ''} k="browser runs" />
          <Kpi v={failed} k="failed runs" tone={failed ? 'red' : undefined} />
          <Kpi v={scan.findings.length} k={scan.findings.length === 1 ? 'guilty pair' : 'guilty pairs'} tone={scan.findings.length ? 'red' : undefined} />
          <Kpi v={0} k={`events sent to Flagsmith${blocked ? ` · ${blocked} blocked` : ''}`} tone="green" />
        </div>
      </section>

      <ol className="story">
        {steps.map((s, i) => (
          <li key={s.title} className={s.state}>
            <span className="n">{s.state === 'done' ? '✓' : i + 1}</span>
            <div><b>{s.title}</b><span>{s.detail}</span></div>
          </li>
        ))}
      </ol>
      <div className="ticker">
        {scanning && <span className="spin" />}
        <span>{scan.error ? 'The scan stopped before it finished.' : scan.summary ? `Scan: ${scan.summary.runs} runs in ${(scan.summary.durationMs / 1000).toFixed(0)} s${done > scan.summary.runs ? ` · ${done - scan.summary.runs} more by the agent and live re-checks` : ''}` : last ?? 'Starting'}</span>
      </div>
      {scan.error && <div className="err" style={{ marginBottom: 16 }}>{scan.error}</div>}

      {scan.findings.some((f) => usedRules(scan, f.id)) && (
        <div className="warn-banner" role="alert" style={{ marginBottom: 16 }}>
          <b>⚠ The agent fell back to built-in rules for {scan.findings.filter((f) => usedRules(scan, f.id)).map((f) => f.id).join(', ')}</b>
          <span>The AI model was unavailable{(() => { const r = scan.findings.map((f) => scan.agent[f.id]?.reason).find(Boolean); return r ? ` (${r})` : ''; })()}. Those proposals come from fixed rules, not the model.</span>
        </div>
      )}

      <div className="scan-main">
        <section className="panel matrix-panel">
          <div className="panel-head">
            <h3>Interaction matrix</h3>
            <span className="muted small">Each cell is two flag values tested together in a real browser.</span>
          </div>
          <div className="panel-body">
            <Matrix scan={scan} onCell={({ finding, run }) => (finding ? onFindings(finding.id) : run && setOpen(run))} />
          </div>
        </section>

        <aside className="scan-side">
          {scanning && <LivePanel scan={scan} running={running} />}
          {scan.findings.length > 0 && (
            <div className="stack" style={{ gap: 12 }}>
              <p className="section-label" style={{ margin: '2px 0 0' }}>Cross-flag bugs</p>
              {scan.findings.map((f) => <FindingCard key={f.id} scan={scan} f={f} onOpen={() => onFindings(f.id)} />)}
            </div>
          )}
          {scan.summary && scan.findings.length === 0 && (
            <div className="allclear"><span className="ok-ring">✓</span><div><b>No cross-flag bugs</b><div className="muted small">Every pair of flag values completes the journey on every viewport.</div></div></div>
          )}
          {scan.experiment && scan.experiment.metrics.length > 0 && <ExperimentCheck report={scan.experiment} />}
        </aside>
      </div>

      <section className="runs">
        <div className="runs-head">
          <h3>All runs <span className="faint">{scan.runs.length}</span></h3>
          <span className="muted small">Click a run for its screenshots and flag values.</span>
          <span className="spacer" />
          <div className="seg" role="group" aria-label="Run view">
            <button className={!detailed ? 'on' : ''} aria-pressed={!detailed} onClick={() => setDetailed(false)}>Compact</button>
            <button className={detailed ? 'on' : ''} aria-pressed={detailed} onClick={() => setDetailed(true)}>Screenshots</button>
          </div>
        </div>
        {byPhase.map((ph) => (
          <div key={ph.key} className={`phase-row ${detailed ? 'detailed' : ''}`}>
            <div className="phase-label">
              <b>{ph.title}</b>
              <span className="faint">{ph.items.length}</span>
              <p>{ph.hint}</p>
            </div>
            {detailed ? (
              <div className="grid">{ph.items.map((r) => <RunCard key={r.id} run={r} scan={scan} onOpen={setOpen} />)}</div>
            ) : (
              <div className="tiles">{ph.items.map((r) => <RunTile key={r.id} run={r} scan={scan} onOpen={setOpen} />)}</div>
            )}
          </div>
        ))}
      </section>
      {open && <RunDrawer run={open} scan={scan} onClose={() => setOpen(null)} />}
    </main>
  );
}

function Kpi({ v, sub, k, tone }: { v: number; sub?: string; k: string; tone?: 'red' | 'green' }) {
  return (
    <div className={`kpi ${tone ?? ''}`}>
      <div className="v">{v}{sub && <span className="sub"> {sub}</span>}</div>
      <div className="k">{k}</div>
    </div>
  );
}

function LivePanel({ scan, running }: { scan: ScanState; running: RunSpec[] }) {
  const recent = scan.status.slice(-5);
  return (
    <div className="panel live-panel">
      <div className="panel-head">
        <h3>Running now</h3>
        <span className="spacer" />
        <span className="badge run">{running.length} browser{running.length === 1 ? '' : 's'}</span>
      </div>
      <div className="panel-body stack" style={{ gap: 10 }}>
        <div className="live-runs">
          {running.slice(0, 4).map((r) => (
            <div key={r.id} className="live-run">
              <span className={`vp-ico ${r.viewport}`} />
              <div className="grow">
                <div className="small ellipsis">{r.label}</div>
                <div className="card-chips">{changedFlags(r, scan.discovery).slice(0, 3).map(([k, v]) => <span key={k} className="chip"><b>{k}</b>={v}</span>)}</div>
              </div>
            </div>
          ))}
          {!running.length && <div className="muted small">Waiting for the next step…</div>}
        </div>
        <ol className="status-log">
          {recent.map((m, i) => <li key={`${scan.status.length - recent.length + i}`} className={i === recent.length - 1 ? 'now' : ''}>{m}</li>)}
        </ol>
      </div>
    </div>
  );
}

function FindingCard({ scan, f, onOpen }: { scan: ScanState; f: Finding; onOpen: () => void }) {
  const fail = scan.runs.find((r) => r.id === f.failRunId);
  const region = fail ? bugRegion(fail, 3 / 4) : null;
  const crash = fail && !fail.blocker?.blockerBox && fail.newSignals.some((s) => s.kind === 'pageerror' || s.kind === 'blank');
  const status = findingStatus(scan, f);
  return (
    <button className={`fcard ${status.cls === 'pass' ? 'fixed' : ''}`} onClick={onOpen}>
      <div className={`fcard-shot ${fail?.viewport ?? ''}`}>
        {fail && (crash ? (
          <div className="crash-thumb">
            <span className="x">✕</span>
            <b>{fail.newSignals.some((s) => s.kind === 'blank') ? 'Blank page' : 'Error'}</b>
            <code>{fail.newSignals.find((s) => s.kind === 'pageerror')?.message ?? fail.newSignals[0]?.message}</code>
          </div>
        ) : (
          <ShotView src={shotUrl(scan.id, fail.shot)} viewport={fail.viewport} region={region} boxes={fail} boxLabel={false} />
        ))}
      </div>
      <div className="fcard-body">
        <div className="row tiny muted"><span className="fid">{f.id}</span><span>{viewportsText(f.viewports)} · {kindLabel(f.signalKind)}</span></div>
        <div className="fcard-title">{headline(f, fail)}</div>
        <span className="pair">
          {Object.entries(f.guilty).map(([k, v], i) => (
            <span key={k} className="row" style={{ gap: 4 }}>{i > 0 && <span className="plus">+</span>}<span className="chip red"><b>{k}</b>={v}</span></span>
          ))}
        </span>
        <div className="row"><span className={`badge ${status.cls}`}>{status.long}</span><span className="spacer" /><span className="go">Review →</span></div>
      </div>
    </button>
  );
}

function RunTile({ run, scan, onOpen }: { run: RunResult | RunSpec; scan: ScanState; onOpen: (r: RunResult) => void }) {
  const res = 'status' in run ? (run as RunResult) : null;
  const changed = changedFlags(run, scan.discovery);
  const tip = `${run.live ? run.live.identity : run.label} · ${run.viewport}${changed.length ? `\n${changed.map(([k, v]) => `${k}=${v}`).join('\n')}` : ''}${res?.status === 'fail' ? `\n✕ ${res.newSignals[0]?.message ?? ''}` : res?.status === 'error' ? '\n! the run itself errored' : ''}`;
  return (
    <button className={`tile ${run.viewport} ${res ? res.status : 'running'}`} title={tip} onClick={() => res && onOpen(res)}>
      {res?.shot ? <img src={shotUrl(scan.id, res.shot)} alt="" loading="lazy" /> : <span className="skeleton" />}
      {res && <i className="st" />}
    </button>
  );
}

function RunCard({ run, scan, onOpen }: { run: RunResult | RunSpec; scan: ScanState; onOpen: (r: RunResult) => void }) {
  const res = 'status' in run ? (run as RunResult) : null;
  const changed = changedFlags(run, scan.discovery);
  const failed = res?.status === 'fail';
  return (
    <article className={`card ${failed ? 'fail' : ''}`} onClick={() => res && onOpen(res)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && res && onOpen(res)}>
      <div className={`thumb ${run.viewport}`}>
        {res?.shot ? <img src={shotUrl(scan.id, res.shot)} alt="" loading="lazy" /> : <div className="skeleton" />}
        <span className="vp">{run.viewport === 'mobile' ? 'Mobile' : 'Desktop'}</span>
      </div>
      <div className="card-body">
        <div className="card-title">
          <span title={run.live ? run.live.identity : run.label}>{run.live ? run.live.identity : run.label}</span>
          {res ? <span className={`badge ${res.status === 'pass' ? 'pass' : res.status === 'error' ? 'warn' : 'fail'}`}>{res.status}</span> : <span className="badge run">running</span>}
        </div>
        <div className="card-chips">
          {run.live && res?.servedFlags
            ? Object.entries(res.servedFlags).filter(([k, v]) => scan.discovery?.flags.find((f) => f.name === k)?.baseline !== v).slice(0, 4).map(([k, v]) => <span key={k} className="chip"><b>{k}</b>={v}</span>)
            : changed.length === 0
              ? <span className="chip">baseline values</span>
              : changed.map(([k, v]) => <span key={k} className="chip"><b>{k}</b>={v}</span>)}
        </div>
        {failed && <div className="card-msg">{res!.newSignals[0]?.message}</div>}
      </div>
    </article>
  );
}

function ExperimentCheck({ report }: { report: NonNullable<ScanState['experiment']> }) {
  const bad = report.metrics.filter((m) => m.status !== 'ok');
  return (
    <div className="panel">
      <div className="panel-head">
        <h3>Experiment check</h3>
        <span className="spacer" />
        <span className={`badge ${bad.length ? 'warn' : 'pass'}`}>{bad.length ? `${bad.length} metric${bad.length > 1 ? 's' : ''} will stay at 0` : 'all metrics fire'}</span>
      </div>
      <div className="panel-body stack" style={{ gap: 12 }}>
        <div className="muted small" style={{ marginTop: -4 }}>Do your Flagsmith metrics listen for events the app actually sends?</div>
        {report.metrics.map((m) => (
          <div key={m.id} className="exp-row">
            <span className={`badge ${m.status === 'ok' ? 'pass' : 'warn'}`}>{m.status === 'ok' ? 'fires' : 'never fires'}</span>
            <div className="grow">
              <div><b>{m.name}</b> <span className="muted">listens for</span> <span className="chip">{m.event}</span></div>
              <div className="small muted" style={{ marginTop: 4 }}>
                {m.status === 'ok'
                  ? `Sent in ${m.firedIn} of ${report.passingRuns} passing journey runs.`
                  : <>Not sent in any of {report.passingRuns} passing runs. The app sends {m.nearMisses.map((n, i) => <span key={n.event}>{i > 0 && ', '}<span className="chip">{n.event}</span> ({n.reason.replace(/^sent at “(.*)”$/, 'sent at: $1')})</span>)}{m.nearMisses.length ? '' : 'no events'}. Event names are case-sensitive and a mismatch fails silently.</>}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
