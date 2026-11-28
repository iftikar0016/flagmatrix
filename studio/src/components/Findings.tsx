import { Fragment, useEffect, useRef, useState } from 'react';
import { api, shotUrl, type ActivityEntry, type Exposure, type Finding, type Proposal, type RunResult, type ScanState } from '../store';
import { ShotView } from './Shot';
import { bugRegion, findingStatus, headline, kindLabel, latestProposal, prettyModel, shotAt, singleRun, viewportsText } from '../lib';
import { RunDrawer } from './RunDrawer';

export function Findings({ scan, selected, onSelect }: { scan: ScanState; selected?: string; onSelect: (id: string) => void }) {
  const finding = scan.findings.find((f) => f.id === selected) ?? scan.findings[0];
  if (!finding) return <main className="page"><div className="empty">No findings yet.</div></main>;
  return (
    <main className="page">
      <div className="findings-layout">
        <aside className="finding-list">
          <p className="section-label">Cross-flag bugs</p>
          {scan.findings.map((f) => {
            const fail = scan.runs.find((r) => r.id === f.failRunId);
            const st = findingStatus(scan, f);
            return (
              <button key={f.id} className={`finding-item ${f.id === finding.id ? 'on' : ''}`} onClick={() => onSelect(f.id)}>
                <div className="row"><span className="fid">{f.id}</span><span className="spacer" />{usedRules(scan, f.id) && <span className="badge warn" title="Proposed by built-in rules, not the model">rules</span>}<span className={`badge ${st.cls}`}>{st.short}</span></div>
                <div className="fi-title">{headline(f, fail)}</div>
                <Pair guilty={f.guilty} />
                <div className="tiny muted">{viewportsText(f.viewports)} · {kindLabel(f.signalKind)}</div>
              </button>
            );
          })}
        </aside>
        <FindingDetail key={finding.id} scan={scan} finding={finding} />
      </div>
    </main>
  );
}

function Pair({ guilty, big }: { guilty: Record<string, string>; big?: boolean }) {
  return (
    <span className={`pair ${big ? 'big' : ''}`}>
      {Object.entries(guilty).map(([k, v], i) => (
        <span key={k} className="row" style={{ gap: 6 }}>
          {i > 0 && <span className="plus">+</span>}
          <span className="chip red"><b>{k}</b>={v}</span>
        </span>
      ))}
    </span>
  );
}

function FindingDetail({ scan, finding }: { scan: ScanState; finding: Finding }) {
  const [drawer, setDrawer] = useState<RunResult | null>(null);
  const run = (id?: string | null) => scan.runs.find((r) => r.id === id);
  const fail = run(finding.failRunId);
  const base = run(finding.baselineRunId);
  const proposal = latestProposal(scan, finding.id);
  const agent = scan.agent[finding.id];
  const expl = proposal?.explanation?.trim();
  const mobile = fail?.viewport === 'mobile';
  const by = proposal?.proposedBy?.kind === 'rules' ? 'built-in rules' : prettyModel(proposal?.proposedBy?.kind === 'model' ? proposal.proposedBy.model : agent?.model);

  return (
    <div className="finding-main">
      <div className="stack" style={{ gap: 18 }}>
        <header className="finding-head">
          <div className="row tiny muted" style={{ gap: 10, marginBottom: 12 }}>
            <span className="fid">{finding.id}</span>
            <span>{viewportsText(finding.viewports)}</span><span className="sep">·</span>
            <span>{kindLabel(finding.signalKind)}</span><span className="sep">·</span>
            <span className={finding.flaky ? 'red-text' : ''}>{finding.flaky ? 'flaky: did not repeat' : 'reproduced twice'}</span>
          </div>
          <h1 className="finding-title">{headline(finding, fail)}<span className="where"> on {viewportsText(finding.viewports)}</span></h1>
          <Pair guilty={finding.guilty} big />
          {expl && (
            <p className="explain">
              {expl}
              <span className="by">{by ? `— ${by}` : ''}</span>
            </p>
          )}
        </header>

        {fail && Object.keys(finding.guilty).length > 1 && <Equation scan={scan} finding={finding} fail={fail} onOpen={setDrawer} />}
        {fail && base && (mobile ? (
          <div className="proof">
            <BeforeAfter scan={scan} base={base} fail={fail} onOpen={setDrawer} />
            <div className="stack" style={{ gap: 16 }}>
              <JourneyTrace run={fail} />
              <ValueGrid scan={scan} finding={finding} />
            </div>
          </div>
        ) : (
          <BeforeAfter scan={scan} base={base} fail={fail} onOpen={setDrawer} />
        ))}
        {!mobile && (
          <div className="two-col even">
            {fail && <JourneyTrace run={fail} />}
            <ValueGrid scan={scan} finding={finding} />
          </div>
        )}
        <Elimination scan={scan} finding={finding} onOpen={setDrawer} />
      </div>

      <aside className="side">
        <RulesWarning scan={scan} findingId={finding.id} proposal={proposal} />
        <Exposures exp={scan.exposure[finding.id]} proposal={proposal} />
        <Approval scan={scan} finding={finding} proposal={proposal} agentState={agent?.state} onOpen={setDrawer} />
        <div className="panel">
          <div className="panel-head">
            <h3>Agent activity</h3>
            {agent?.model && <span className="model-chip"><i />{prettyModel(agent.model)}</span>}
            <span className="spacer" />
            {agent?.state === 'running' && <span className="badge run">investigating</span>}
          </div>
          <div className="panel-body"><ActivityLog entries={scan.activity[finding.id] ?? []} running={agent?.state === 'running'} /></div>
        </div>
      </aside>
      {drawer && <RunDrawer run={drawer} scan={scan} onClose={() => setDrawer(null)} />}
    </div>
  );
}

/* ---------------- A alone + B alone = broken ---------------- */

function Equation({ scan, finding, fail, onOpen }: { scan: ScanState; finding: Finding; fail: RunResult; onOpen: (r: RunResult) => void }) {
  const step = fail.shotStep;
  const mobile = fail.viewport === 'mobile';
  const region = bugRegion(fail, mobile ? 4 / 3 : 16 / 10) ?? (mobile ? { x: 0, y: 0, width: 390, height: 520 } : null);
  const singles = Object.entries(finding.guilty).map(([k, v]) => ({ k, v, run: singleRun(scan, fail.viewport, k, v) }));
  const crash = !fail.blocker?.blockerBox && fail.newSignals.some((s) => s.kind === 'pageerror' || s.kind === 'blank');
  const failMsg = fail.newSignals.find((s) => s.kind === 'pageerror')?.message ?? fail.newSignals[0]?.message;
  return (
    <section className="equation">
      {singles.map((s, i) => (
        <Fragment key={s.k}>
          {i > 0 && <span className="op">+</span>}
          <figure className={`eq-tile ${s.run?.status === 'pass' ? 'ok' : s.run ? 'bad' : 'none'}`} onClick={() => s.run && onOpen(s.run)}>
            <figcaption><span className="chip"><b>{s.k}</b>={s.v}</span><span className="eq-alone">alone</span></figcaption>
            {s.run ? <ShotView src={shotUrl(scan.id, shotAt(s.run, step))} viewport={fail.viewport} region={region} /> : <div className="shotview missing">no single-flag run</div>}
            <div className={`eq-res ${s.run?.status === 'pass' ? 'ok' : s.run ? 'bad' : 'none'}`}>{s.run?.status === 'pass' ? '✓ journey completes' : s.run ? '✕ fails on its own too' : 'not run'}</div>
          </figure>
        </Fragment>
      ))}
      <span className="op eq">=</span>
      <figure className="eq-tile bad" onClick={() => onOpen(fail)}>
        <figcaption><span className="chip red">{singles.length === 2 ? 'both together' : 'all together'}</span></figcaption>
        <ShotView src={shotUrl(scan.id, fail.shot)} viewport={fail.viewport} region={region} boxes={fail}>
          {crash && <div className="crash sm"><b>{fail.newSignals.some((x) => x.kind === 'blank') ? 'Blank page' : 'Error'}</b><code>{failMsg}</code></div>}
        </ShotView>
        <div className="eq-res bad">✕ {fail.blocker?.blocker ? `stuck at ${fail.failedStepLabel ?? 'a step'}` : crash ? `crashes at ${fail.failedStepLabel ?? 'a step'}` : (failMsg ?? 'fails')}</div>
      </figure>
    </section>
  );
}

/* ---------------- before / after ---------------- */

function BeforeAfter({ scan, base, fail, onOpen }: { scan: ScanState; base: RunResult; fail: RunResult; onOpen: (r: RunResult) => void }) {
  const [pos, setPos] = useState(50);
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef(false);
  const mobile = fail.viewport === 'mobile';
  const step = fail.shotStep;
  const baseShot = shotAt(base, step);
  const appUrl = scan.status.map((m) => m.match(/^Opening (\S+)/)?.[1]).find(Boolean) ?? '';
  const move = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    setPos(Math.max(0, Math.min(100, ((clientX - r.left) / r.width) * 100)));
  };
  useEffect(() => {
    const up = () => (drag.current = false);
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
  }, []);
  const crash = !fail.blocker?.blockerBox && fail.newSignals.some((x) => x.kind === 'blank' || x.kind === 'pageerror');
  return (
    <div className="panel ba-panel">
      <div className="panel-head">
        <h3>Before and after</h3>
        <span className="spacer" />
        <button className="btn btn-ghost btn-sm" onClick={() => onOpen(fail)}>Open run</button>
      </div>
      <div className="panel-body">
        <div className="ba-tags" style={{ maxWidth: mobile ? 320 : undefined }}>
          <span className="tag l">◂ Today’s flags</span>
          <span className="tag r">With the pair ▸</span>
        </div>
        <div className={`device ${mobile ? 'phone' : 'browser'}`}>
          {!mobile && (
            <div className="browser-bar"><i /><i /><i /><span className="url">{appUrl.replace(/^https?:\/\//, '') || 'your app'}</span></div>
          )}
          {mobile && <span className="notch" />}
          <div
            ref={ref}
            className="ba"
            role="slider"
            tabIndex={0}
            aria-label="Compare today’s flags (left) with the guilty pair (right)"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(pos)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setPos((p) => Math.max(0, Math.min(100, p + (e.key === 'ArrowLeft' ? -5 : 5)))); }
              if (e.key === 'Home') setPos(0);
              if (e.key === 'End') setPos(100);
            }}
            onPointerDown={(e) => { drag.current = true; move(e.clientX); }}
            onPointerMove={(e) => drag.current && move(e.clientX)}
          >
            <ShotView src={shotUrl(scan.id, fail.shot)} viewport={fail.viewport} boxes={fail}>
              {crash && (
                <div className="crash right">
                  <b>{fail.newSignals.some((x) => x.kind === 'blank') ? 'The page went blank' : 'The page threw an error'}</b>
                  <code>{fail.newSignals.find((x) => x.kind === 'pageerror')?.message ?? fail.newSignals[0]?.message}</code>
                </div>
              )}
            </ShotView>
            <div className="layer" style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}>
              <ShotView src={shotUrl(scan.id, baseShot)} viewport={fail.viewport} />
            </div>
            <div className="handle" style={{ left: `${pos}%` }}><div className="knob">⇆</div></div>
          </div>
        </div>
        <div className="ba-legend">
          <span className="faint">Drag the handle, or focus it and use ← →.</span>
          {fail.blocker?.blockerBox && <span><i style={{ background: '#ff4d5e' }} />{fail.blocker.blocker}</span>}
          {fail.blocker?.targetBox && <span><i className="dashed" />{fail.blocker.target}</span>}
          {!fail.blocker?.blockerBox && fail.newSignals.slice(0, 1).map((s) => <span key={s.key}><i style={{ background: '#ff4d5e' }} />{s.message.slice(0, 140)}</span>)}
        </div>
      </div>
    </div>
  );
}

/* ---------------- the journey up to the failure ---------------- */

function JourneyTrace({ run }: { run: RunResult }) {
  const shots = [...run.shots].sort((a, b) => a.step - b.step);
  const failed = run.failedStep;
  const steps = shots.filter((s) => failed === null || s.step < failed);
  const reason = run.newSignals.find((s) => s.kind === 'pageerror')?.message ?? run.newSignals[0]?.message;
  return (
    <div className="panel">
      <div className="panel-head"><h3>The journey</h3><span className="muted small">{run.viewport}</span></div>
      <div className="panel-body">
        <ol className="trace">
          {steps.map((s) => <li key={s.step} className="ok"><span className="t-dot">✓</span><span>{s.label}</span></li>)}
          {failed !== null && (
            <li className="bad">
              <span className="t-dot">✕</span>
              <div>
                <div>{run.failedStepLabel}</div>
                <div className="t-why">{run.blocker?.blocker ? `blocked by ${run.blocker.blocker}` : reason}</div>
              </div>
            </li>
          )}
        </ol>
      </div>
    </div>
  );
}

/* ---------------- how the scan isolated it ---------------- */

function Elimination({ scan, finding, onOpen }: { scan: ScanState; finding: Finding; onOpen: (r: RunResult) => void }) {
  const runs = finding.isolationRunIds.map((id) => scan.runs.find((r) => r.id === id)).filter(Boolean) as RunResult[];
  const resets = runs.filter((r) => r.phase === 'isolate').map((r) => ({ r, flag: r.label.match(/^Reset (\S+) to/)?.[1] ?? '' }));
  const confirms = runs.filter((r) => r.phase === 'confirm');
  const flags = resets.map((x) => x.flag);
  // The original failing combination is re-run at the end as "Repeat the original failure".
  const original = confirms.find((r) => r.label.startsWith('Repeat'));
  const valueOf = (flag: string) => original?.combo[flag] ?? finding.guilty[flag] ?? '?';
  const verdict: Record<string, 'in' | 'out'> = {};
  return (
    <div className="panel">
      <div className="panel-head">
        <h3>How the scan isolated it</h3>
        <span className="muted small">Each flag is put back to today’s value; only the ones that matter stay.</span>
      </div>
      <div className="panel-body elim">
        <div className="elim-row first">
          <span className="elim-n">0</span>
          <div>
            <div className="elim-chips">{flags.map((f) => <span key={f} className="chip">{f}={valueOf(f)}</span>)}</div>
            <div className="elim-v out">A run with {flags.length} flags changed fails.</div>
          </div>
        </div>
        {resets.map(({ r, flag }, i) => {
          const out = r.status === 'fail';
          verdict[flag] = out ? 'out' : 'in';
          const snapshot = { ...verdict };
          return (
            <button key={r.id} className="elim-row" onClick={() => onOpen(r)}>
              <span className={`elim-n ${out ? '' : 'in'}`}>{i + 1}</span>
              <div>
                <div className="elim-chips">
                  {flags.map((f) => (
                    <span key={f} className={`chip ${f === flag ? (out ? 'struck now' : 'red now') : snapshot[f] === 'out' ? 'struck' : snapshot[f] === 'in' ? 'red' : ''}`}>{f}={valueOf(f)}</span>
                  ))}
                </div>
                <div className={`elim-v ${out ? 'out' : 'in'}`}>Put back <b>{flag}</b>: {out ? 'still fails, so it is not the cause' : 'the journey passes, so it is part of the cause'}</div>
              </div>
            </button>
          );
        })}
        <div className="elim-confirm">
          {confirms.map((r) => (
            <button key={r.id} className="elim-c" onClick={() => onOpen(r)}>
              <span className={`badge ${r.status === 'fail' ? 'fail' : 'pass'}`}>{r.status === 'fail' ? 'fails again' : 'passed'}</span>
              <span className="small">{r.label.replace(/^Confirm: only /, 'Only ')}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---------------- the guilty pair's value grid ---------------- */

function ValueGrid({ scan, finding }: { scan: ScanState; finding: Finding }) {
  const vp = finding.viewports[0];
  const flags = scan.discovery?.flags ?? [];
  const runs = scan.runs.filter((r) => r.viewport === vp && r.phase !== 'live');
  const [ga, gb] = Object.keys(finding.guilty);
  const fa = flags.find((f) => f.name === ga);
  const fb = flags.find((f) => f.name === gb);
  if (!fa || !fb) return null;
  const explains = (r: RunResult) => r.status === 'fail' && Object.entries(finding.guilty).every(([k, v]) => r.combo[k] === v);
  return (
    <div className="panel">
      <div className="panel-head"><h3>Only one cell breaks</h3><span className="muted small">{vp}</span></div>
      <div className="panel-body">
        <table className="vgrid">
          <thead>
            <tr><th className="corner"><span className="cx">{fb.name} →</span><span className="cy">{fa.name} ↓</span></th>{fb.options.map((o) => <th key={o.id}>{o.id}</th>)}</tr>
          </thead>
          <tbody>
            {fa.options.map((oa) => (
              <tr key={oa.id}>
                <th className="rowh">{oa.id}</th>
                {fb.options.map((ob) => {
                  const rs = runs.filter((r) => r.combo[fa.name] === oa.id && r.combo[fb.name] === ob.id);
                  const bad = rs.some(explains);
                  const ok = !bad && rs.some((r) => r.status === 'pass');
                  return <td key={ob.id} className={bad ? 'bad' : ok ? 'ok' : ''}><span>{bad ? '✕' : ok ? '✓' : '·'}</span><small>{rs.length} run{rs.length === 1 ? '' : 's'}</small></td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small" style={{ margin: '12px 0 0' }}>Every other value pair of these two flags completes the journey.</p>
      </div>
    </div>
  );
}

/* ---------------- live exposure ---------------- */

function Exposures({ exp, proposal }: { exp?: { before?: Exposure[]; after?: Exposure[] }; proposal?: Proposal }) {
  if (!exp?.before) return null;
  const after = proposal && ['rechecking', 'verified', 'not_fixed'].includes(proposal.status) ? exp.after : undefined;
  const total = (xs: Exposure[]) => xs.reduce((n, e) => n + e.exposed, 0);
  const sampled = exp.before.reduce((n, e) => n + e.sampled, 0);
  const now = after ? total(after) : total(exp.before);
  return (
    <div className={`panel expo ${now ? 'bad' : 'good'}`}>
      <div className="panel-head">
        <h3>Who is affected right now</h3>
        <span className="spacer" />
        <span className="chip accent"><i className="live-dot on" />live Flagsmith</span>
      </div>
      <div className="panel-body exposure">
        <div className="expo-big">
          {after ? (
            <>
              <span className="num strike">{total(exp.before)}</span>
              <span className="arrow">→</span>
              <span className={`num ${now ? 'red' : 'green'}`}>{now}</span>
            </>
          ) : (
            <span className={`num ${now ? 'red' : 'green'}`}>{now}</span>
          )}
          <span className="of">of {sampled} sample users<br />{after ? (now ? 'still get the pair' : 'get the pair after the fix') : 'get this exact pair'}</span>
        </div>
        {exp.before.map((e) => {
          const a = after?.find((x) => x.viewport === e.viewport);
          return (
            <div key={e.viewport} className="expo-row">
              <span className="muted small">{e.viewport}</span>
              <div className="dots">{e.probes.map((p, i) => <i key={i} style={{ animationDelay: `${i * 25}ms`, transitionDelay: `${i * 40}ms` }} className={a ? (a.probes[i]?.exposed ? 'hit' : p.exposed ? 'fixed' : '') : p.exposed ? 'hit' : ''} />)}</div>
              <span className="mono small" style={{ color: (a ? a.exposed : e.exposed) ? 'var(--red)' : 'var(--green)' }}>{a ? a.exposed : e.exposed}/{e.sampled}</span>
            </div>
          );
        })}
        <div className="muted small">
          {after
            ? 'Same identities, same traits, asked again after the change.'
            : 'Real Flags API answers for fixed probe identities that send the same traits as the app. Read-only.'}
        </div>
      </div>
    </div>
  );
}

/* ---------------- activity log ---------------- */

const SRC: Record<string, { label: string; icon: string }> = {
  'flagsmith-mcp': { label: 'Flagsmith MCP', icon: '◆' },
  'flagsmith-api': { label: 'Flagsmith API', icon: '◆' },
  flagmatrix: { label: 'Browser', icon: '▶' },
  rules: { label: 'Built-in rules', icon: '▶' },
  model: { label: 'Model', icon: '✦' },
};

function ActivityLog({ entries, running }: { entries: ActivityEntry[]; running: boolean }) {
  if (!entries.length && !running) return <div className="muted small">The agent runs after the scan, once per finding.</div>;
  return (
    <div className="log">
      {entries.map((e, i) => {
        const src = SRC[e.source ?? 'model'] ?? SRC.model;
        const args = e.args && Object.keys(e.args as object).length ? JSON.stringify(e.args) : '';
        return (
          <div key={i} className={`log-item src-${e.source ?? 'model'} kind-${e.kind}`}>
            <span className="log-dot">{e.kind === 'error' ? '!' : e.kind === 'proposal' ? '✓' : src.icon}</span>
            <div style={{ minWidth: 0 }}>
              <div className="log-top">
                <span className="src">{src.label}</span>
                {e.tool && <span className="tool">{e.tool.replace(/^flagsmith_/, '')}</span>}
                {e.ms !== undefined && <span className="ms">{e.ms < 1000 ? `${e.ms} ms` : `${(e.ms / 1000).toFixed(1)} s`}</span>}
              </div>
              {args && e.kind !== 'proposal' && <div className="log-args">{args.length > 140 ? args.slice(0, 140) + '…' : args}</div>}
              <div className={`log-sum ${e.kind === 'tool' && /^[{[]/.test(e.summary) ? 'code' : ''}`}>{e.summary.replace(/\*\*|`/g, '')}</div>
            </div>
          </div>
        );
      })}
      {running && <div className="thinking"><i /><i /><i /> investigating</div>}
    </div>
  );
}

/* ---------------- approval ---------------- */

function Approval({ scan, finding, proposal, agentState, onOpen }: { scan: ScanState; finding: Finding; proposal?: Proposal; agentState?: string; onOpen: (r: RunResult) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const call = async (path: string) => {
    setBusy(true); setError(null);
    try { await api(path, {}); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const act = (what: 'approve' | 'dismiss' | 'undo') => proposal && call(`/scans/${scan.id}/proposals/${proposal.id}/${what}`);
  const ask = () => call(`/scans/${scan.id}/findings/${finding.id}/investigate`);
  const status = findingStatus(scan, finding);
  const errorBox = error && <div className="err" style={{ margin: '0 16px 14px' }}>{error}</div>;

  if (!proposal || proposal.status === 'dismissed') {
    return (
      <div className="approval">
        <div className="approval-head">
          <span className="section-label" style={{ margin: 0 }}>Proposed change</span>
          <h3>{agentState === 'running' ? 'The agent is investigating…' : proposal?.status === 'dismissed' ? 'Dismissed. Nothing was changed.' : 'No proposal yet'}</h3>
          <div className="muted small">The agent reads Flagsmith and re-runs the app, then stops here with one proposed change.</div>
        </div>
        {errorBox}
        {agentState !== 'running' && (
          <div className="approval-actions"><button className="btn" disabled={busy} onClick={ask}>{proposal ? 'Ask the agent again' : 'Investigate'}</button></div>
        )}
      </div>
    );
  }

  const st = proposal.status;
  const liveAfter = proposal.liveRunIdsAfter.map((id) => scan.runs.find((r) => r.id === id)).filter(Boolean) as RunResult[];
  const steps: { label: string; detail?: string; state: 'done' | 'now' | 'todo' | 'bad' }[] = [
    { label: 'Approved by you', state: 'done' },
    { label: 'Applying in Flagsmith', detail: st === 'applying' ? proposal.statusDetail : proposal.appliedAt ? `Written ${new Date(proposal.appliedAt).toLocaleTimeString()}` : undefined, state: st === 'applying' ? 'now' : st === 'failed' && !proposal.appliedAt ? 'bad' : 'done' },
    { label: 'Re-checking against live Flagsmith', detail: st === 'rechecking' ? proposal.statusDetail : undefined, state: st === 'rechecking' ? 'now' : st === 'applying' ? 'todo' : st === 'not_fixed' ? 'bad' : st === 'failed' && !proposal.appliedAt ? 'todo' : 'done' },
    { label: st === 'not_fixed' ? 'Not fixed' : 'Verified fixed', detail: ['verified', 'not_fixed', 'undone', 'undoing'].includes(st) ? proposal.statusDetail : undefined, state: st === 'verified' || ((st === 'undone' || st === 'undoing') && proposal.verifiedAt) ? 'done' : st === 'not_fixed' ? 'bad' : 'todo' },
  ];

  return (
    <div className={`approval ${st === 'proposed' ? 'waiting' : st === 'verified' ? 'ok' : ''}`}>
      <div className="approval-head">
        <div className="row">
          <span className="section-label" style={{ margin: 0 }}>Proposed change</span>
          <span className="spacer" />
          <span className={`badge ${status.cls}`}>{st === 'verified' ? 'verified fixed' : status.short}</span>
        </div>
        <h3>{proposal.title}</h3>
        {proposal.rationale && <div className="muted small">{proposal.rationale}</div>}
        <div className="row tiny" style={{ marginTop: 2 }}>
          {proposal.proposedBy?.kind === 'rules'
            ? <span className="badge warn">proposed by built-in rules, not the model</span>
            : proposal.proposedBy?.kind === 'model' && <span className="model-chip"><i />proposed by {prettyModel(proposal.proposedBy.model)}</span>}
        </div>
      </div>
      <div className="diff">
        <div className="diff-meta"><span>flag <b>{proposal.flag}</b></span><span>·</span><span>environment <b>{proposal.environmentName}</b></span></div>
        {proposal.changes.map((c) => (
          <div key={c.scope} className="diff-line">
            <span className="diff-scope">{c.scope}</span>
            <span className="diff-del">− {c.from}</span>
            <span className="diff-add">+ {c.to}</span>
          </div>
        ))}
      </div>
      {st === 'proposed' ? (
        <>
          <div className="boundary"><span className="lock">⛨</span><span><b>The agent cannot write to Flagsmith.</b> Approve sends exactly this change from FlagMatrix's server, then re-checks the app against live Flagsmith.</span></div>
          <div className="approval-actions">
            <button className="btn btn-approve" disabled={busy} onClick={() => act('approve')}>Approve and apply</button>
            <button className="btn" disabled={busy} onClick={() => act('dismiss')}>Dismiss</button>
          </div>
          {errorBox}
        </>
      ) : (
        <>
          <div className="stepper">
            {steps.map((s) => (
              <div key={s.label} className={`stp ${s.state}`}>
                <span className="c">{s.state === 'done' ? '✓' : s.state === 'bad' ? '✕' : ''}</span>
                <div><div>{s.label}</div>{s.detail && <div className="d">{s.detail}</div>}</div>
              </div>
            ))}
            {st === 'failed' && <div className="err">{proposal.statusDetail}</div>}
          </div>
          {liveAfter[0]?.shot && (
            <div className="verified" style={liveAfter[0].status === 'pass' ? undefined : { borderColor: 'var(--red-line)' }}>
              <img src={shotUrl(scan.id, liveAfter[0].shot)} alt="Live re-check" onClick={() => onOpen(liveAfter[0])} style={{ cursor: 'pointer' }} />
              <div className="cap" style={liveAfter[0].status === 'pass' ? undefined : { color: 'var(--red)', background: 'var(--red-soft)' }}>
                {liveAfter[0].status === 'pass' ? '✓' : '✕'} {liveAfter[0].live?.identity} on live Flagsmith, {liveAfter[0].viewport}: {liveAfter[0].status === 'pass' ? 'journey completes' : 'still fails'}
              </div>
            </div>
          )}
          <div className="approval-actions">
            <a className="btn" href={proposal.dashboardUrl} target="_blank" rel="noreferrer">Open in Flagsmith ↗</a>
            <span className="spacer" />
            {proposal.appliedAt && !proposal.undoneAt && ['verified', 'not_fixed', 'failed'].includes(st) && (
              <button className="btn btn-ghost" disabled={busy} onClick={() => act('undo')}>↶ Undo</button>
            )}
            {st === 'undone' && <button className="btn" disabled={busy} onClick={ask}>Ask the agent again</button>}
          </div>
          {errorBox}
        </>
      )}
    </div>
  );
}

/** True when this finding's current investigation or proposal came from the built-in rules. */
export function usedRules(scan: ScanState, findingId: string) {
  const p = latestProposal(scan, findingId);
  if (p && p.status !== 'dismissed') return p.proposedBy?.kind === 'rules';
  return scan.agent[findingId]?.mode === 'rules';
}

/** Impossible to miss: the model was unavailable and fixed rules made (or are making) the proposal. */
function RulesWarning({ scan, findingId, proposal }: { scan: ScanState; findingId: string; proposal?: Proposal }) {
  const agent = scan.agent[findingId];
  if (agent?.state === 'failed') {
    return (
      <div className="warn-banner bad" role="alert">
        <b>The investigation stopped</b>
        <span>{agent.message}</span>
      </div>
    );
  }
  if (!usedRules(scan, findingId)) return null;
  const reason = (proposal?.proposedBy?.kind === 'rules' ? proposal.proposedBy.reason : undefined) ?? agent?.reason ?? 'unknown reason';
  return (
    <div className="warn-banner" role="alert">
      <b>⚠ Built-in rules, not the AI model</b>
      <span>The model was unavailable ({reason}), so fixed rules investigated this finding and made the proposal. The boundary is the same: nothing changes in Flagsmith without your approval.</span>
      <span className="small">Fix the model setting in <span className="mono">.env</span>, restart, then dismiss the proposal and press “Ask the agent again”.</span>
    </div>
  );
}
