import { useMemo, useState } from 'react';
import { changedFlags, shotUrl, type RunResult, type RunSpec, type ScanState } from '../store';
import { RunDrawer } from './RunDrawer';

const PHASES: { key: string; title: string; hint: string; match: (p: string) => boolean }[] = [
  { key: 'baseline', title: 'Baseline', hint: 'Today’s flags, as an anonymous visitor gets them. Everything else is compared with this.', match: (p) => p === 'baseline' },
  { key: 'single', title: 'Every flag alone', hint: 'Each flag value changed on its own.', match: (p) => p === 'single' },
  { key: 'pairwise', title: 'Pairwise', hint: 'The smallest set of runs in which every pair of flag values meets.', match: (p) => p === 'pairwise' },
  { key: 'isolate', title: 'Isolating the cause', hint: 'Flags put back one at a time until only the guilty pair is left, then confirmed twice.', match: (p) => p === 'isolate' || p === 'confirm' },
  { key: 'live', title: 'Live Flagsmith', hint: 'Real users’ flags, no mocking.', match: (p) => p === 'live' },
];

export function ScanView({ scan, onFindings }: { scan: ScanState; onFindings: (id?: string) => void }) {
  const [open, setOpen] = useState<RunResult | null>(null);
  const running = Object.values(scan.running);
  const done = scan.runs.length;
  const failed = scan.runs.filter((r) => r.status === 'fail').length;
  const extra = scan.runs.filter((r) => ['isolate', 'confirm', 'live'].includes(r.phase)).length + running.filter((r) => ['isolate', 'confirm', 'live'].includes(r.phase)).length;
  const planned = (scan.plan?.runs ?? 0) + extra;
  const pct = scan.summary ? 100 : planned ? Math.min(98, (done / planned) * 100) : 4;
  const blocked = scan.runs.reduce((n, r) => n + r.eventsBlocked, 0);
  const last = scan.status[scan.status.length - 1];

  const byPhase = useMemo(() => {
    const all: (RunResult | RunSpec)[] = [...scan.runs, ...running];
    return PHASES.map((ph) => ({ ...ph, items: all.filter((r) => ph.match(r.phase)) })).filter((p) => p.items.length);
  }, [scan.runs, running]);

  const flagCount = scan.discovery ? Math.min(8, scan.discovery.flags.length) : 0;

  return (
    <main className="page">
      <div className="scan-head">
        <div>
          <div className="muted small mono">{scan.discovery ? new URL(scan.discovery.flagsApiBase).host : 'Connecting…'}</div>
          <h2>{scan.summary ? 'Scan complete' : scan.error ? 'Scan stopped' : 'Scanning'}</h2>
          {scan.plan && (
            <div className="coverage">
              <span><b>{flagCount}</b> flags</span>
              <span><b>{scan.plan.total}</b> combinations</span>
              <span className="arrow">→</span>
              <span><b>{scan.plan.pairwise}</b> pairwise runs</span>
              <span className="faint">every pair of flag values covered · × {scan.plan.viewports.length} viewports</span>
            </div>
          )}
        </div>
        <div className="kpis">
          <div className="kpi"><div className="v">{done}<span className="faint" style={{ fontSize: 14 }}>{planned ? ` / ${planned}` : ''}</span></div><div className="k">browser runs</div></div>
          <div className={`kpi ${failed ? 'red' : ''}`}><div className="v">{failed}</div><div className="k">failed runs</div></div>
          <div className="kpi green"><div className="v">0</div><div className="k">test events sent to Flagsmith{blocked ? ` · ${blocked} blocked` : ''}</div></div>
        </div>
      </div>
      <div className="progress"><div style={{ width: `${pct}%` }} /></div>
      <div className="ticker">
        {!scan.summary && !scan.error && <span className="spin" />}
        <span>{scan.error ?? (scan.summary ? `${scan.summary.runs} runs in ${(scan.summary.durationMs / 1000).toFixed(0)} s` : last ?? 'Starting')}</span>
      </div>
      {scan.error && <div className="err" style={{ marginBottom: 16 }}>{scan.error}</div>}

      {scan.findings.length > 0 && (
        <div className="banner-cta">
          <span style={{ fontSize: 18 }}>⚠</span>
          <div className="grow">
            <div style={{ fontWeight: 600 }}>{scan.findings.length} cross-flag bug{scan.findings.length > 1 ? 's' : ''} found</div>
            <div className="small muted">Each flag passes on its own. These pairs do not.</div>
          </div>
          <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {scan.findings.map((f) => (
              <button key={f.id} className="btn" onClick={() => onFindings(f.id)}>
                <span className="pair">
                  {Object.entries(f.guilty).map(([k, v], i) => (
                    <span key={k} className="row" style={{ gap: 4 }}>{i > 0 && <span className="plus">+</span>}<span className="chip red"><b>{k}</b>={v}</span></span>
                  ))}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
      {scan.summary && scan.findings.length === 0 && (
        <div className="banner-cta ok"><span>✓</span><div className="grow">No cross-flag bugs: every pair of flag values completes the journey.</div></div>
      )}

      {byPhase.map((ph) => (
        <section key={ph.key}>
          <div className="phase">
            <h4>{ph.title}</h4>
            <span>{ph.hint}</span>
            <span className="faint">· {ph.items.length}</span>
          </div>
          <div className="grid">
            {ph.items.map((r) => <RunCard key={r.id} run={r} scan={scan} onOpen={setOpen} />)}
          </div>
        </section>
      ))}
      {open && <RunDrawer run={open} scan={scan} onClose={() => setOpen(null)} />}
    </main>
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
          <span>{run.live ? run.live.identity : run.label}</span>
          {res ? <span className={`badge ${res.status === 'pass' ? 'pass' : 'fail'}`}>{res.status}</span> : <span className="badge run">running</span>}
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
