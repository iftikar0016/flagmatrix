import { useEffect, useRef } from 'react';
import { shotUrl, type RunResult, type ScanState } from '../store';
import { ShotView } from './Shot';

export function RunDrawer({ run, scan, onClose }: { run: RunResult; scan: ScanState; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    close.current?.focus();
    return () => prev?.focus?.();
  }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const flags = scan.discovery?.flags ?? [];
  return (
    <>
      <div className="drawer-back" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label="Run details">
        <div className="drawer-head">
          <span className={`badge ${run.status === 'pass' ? 'pass' : run.status === 'error' ? 'warn' : 'fail'}`}>{run.status}</span>
          <div className="grow" style={{ fontWeight: 600 }}>{run.label}</div>
          <span className="chip">{run.viewport}</span>{run.live && <span className="chip accent">live</span>}
          <button ref={close} className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="drawer-body">
          {run.shot && (
            <div className="drawer-shot" style={{ maxWidth: run.viewport === 'mobile' ? 300 : '100%' }}>
              <ShotView src={shotUrl(scan.id, run.shot)} viewport={run.viewport} boxes={run.status === 'fail' ? run : null} />
            </div>
          )}
          {run.newSignals.length > 0 && (
            <div className="panel">
              <div className="panel-head"><h3>What went wrong (not in the baseline)</h3></div>
              <div className="panel-body stack" style={{ gap: 8 }}>
                {run.newSignals.map((s) => <div key={s.key} className="small"><span className="chip red">{s.kind}</span> {s.message}</div>)}
              </div>
            </div>
          )}
          <div className="panel">
            <div className="panel-head"><h3>Flag values in this run</h3>{run.live && <span className="chip accent">live Flagsmith · {run.live.identity}</span>}</div>
            <div className="panel-body">
              <dl className="kv mono">
                {Object.entries(run.live ? run.servedFlags ?? {} : run.combo).map(([k, v]) => {
                  const base = flags.find((f) => f.name === k)?.baseline;
                  return (
                    <div key={k} style={{ display: 'contents' }}>
                      <dt>{k}</dt>
                      <dd>{v !== base ? <b style={{ color: 'var(--accent)' }}>{v}</b> : v}{v !== base && <span className="faint"> (baseline {base})</span>}</dd>
                    </div>
                  );
                })}
              </dl>
            </div>
          </div>
          {run.shots.length > 0 && (
            <div>
              <p className="section-label">Journey</p>
              <div className="shots-strip">
                {[...run.shots].sort((a, b) => a.step - b.step).map((s) => (
                  <figure key={s.file}>
                    <img src={shotUrl(scan.id, s.file)} alt={s.label} loading="lazy" />
                    <figcaption>{s.step + 1}. {s.label}</figcaption>
                  </figure>
                ))}
              </div>
            </div>
          )}
          <div className="faint small mono">{run.id} · {(run.durationMs / 1000).toFixed(1)} s · {run.eventsBlocked} events blocked</div>
        </div>
      </aside>
    </>
  );
}
