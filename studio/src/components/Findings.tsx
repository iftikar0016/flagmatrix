import { useEffect, useMemo, useRef, useState } from 'react';
import { api, shotUrl, type ActivityEntry, type Exposure, type Finding, type Proposal, type RunResult, type ScanState } from '../store';
import { Boxes, VP } from './Shot';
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
            const p = latestProposal(scan, f.id);
            return (
              <button key={f.id} className={`finding-item ${f.id === finding.id ? 'on' : ''}`} onClick={() => onSelect(f.id)}>
                <div className="row"><span className="fid">{f.id}</span><span className="spacer" />{usedRules(scan, f.id) && <span className="badge warn" title="Proposed by built-in rules, not the model">rules</span>}<StatusBadge scan={scan} f={f} p={p} /></div>
                <Pair guilty={f.guilty} />
                <div className="tiny muted">{f.viewports.join(' + ')} · {f.signalKind === 'pageerror' ? 'crash' : f.signalKind === 'step' ? 'blocked step' : f.signalKind}</div>
              </button>
            );
          })}
        </aside>
        <FindingDetail key={finding.id} scan={scan} finding={finding} />
      </div>
    </main>
  );
}

const latestProposal = (scan: ScanState, fid: string) => Object.values(scan.proposals).filter((p) => p.findingId === fid).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

function StatusBadge({ scan, f, p }: { scan: ScanState; f: Finding; p?: Proposal }) {
  if (p?.status === 'verified') return <span className="badge pass">fixed</span>;
  if (p?.status === 'proposed') return <span className="badge warn">needs approval</span>;
  if (p && ['applying', 'rechecking', 'undoing'].includes(p.status)) return <span className="badge run">{p.status}</span>;
  if (scan.agent[f.id]?.state === 'running') return <span className="badge run">agent</span>;
  if (p?.status === 'undone') return <span className="badge plain">undone</span>;
  return <span className="badge fail">open</span>;
}

function Pair({ guilty }: { guilty: Record<string, string> }) {
  return (
    <span className="pair">
      {Object.entries(guilty).map(([k, v], i) => (
        <span key={k} className="row" style={{ gap: 4 }}>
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
  const title = expl ? expl.match(/^(.+?[.!?])(\s|$)/)?.[1] ?? expl : finding.summary;
  const rest = expl ? expl.slice(title.length).trim() : '';

  return (
    <div className="finding-main">
      <div className="stack">
        <div>
          <Pair guilty={finding.guilty} />
          <h2 className="finding-title" style={{ marginTop: 12 }}>{title}</h2>
          {rest && <p className="explain" style={{ margin: '-2px 0 14px' }}>{rest} <span className="faint small">— {proposal?.proposedBy?.kind === 'rules' ? 'built-in rules' : 'agent’s explanation'}</span></p>}
          <div className="facts">
            {Object.entries(finding.aloneOk).map(([k, ok]) => (
              <span key={k} className={`fact ${ok ? 'ok' : 'bad'}`}>{ok ? '✓' : '✕'} {k} alone {ok ? 'passes' : 'fails'}</span>
            ))}
            <span className="fact bad">✕ together they fail on {finding.viewports.join(' and ')}</span>
            <span className={`fact ${finding.flaky ? 'bad' : ''}`}>{finding.flaky ? 'flaky: did not repeat' : '↻ reproduced twice'}</span>
          </div>
        </div>

        {fail && base && <BeforeAfter scanId={scan.id} base={base} fail={fail} onOpen={setDrawer} />}

        <div className="panel">
          <div className="panel-head"><h3>Where it breaks</h3><span className="muted small">{finding.viewports[0]} · from {scan.runs.filter((r) => r.viewport === finding.viewports[0] && r.phase !== 'live').length} runs</span></div>
          <div className="panel-body"><Heatmap scan={scan} finding={finding} /></div>
        </div>

        <div className="panel">
          <div className="panel-head"><h3>How the scan isolated it</h3></div>
          <div className="panel-body stack" style={{ gap: 6 }}>
            {finding.isolationRunIds.map((id) => run(id)).filter(Boolean).map((r) => (
              <button key={r!.id} className="row btn-ghost" style={{ border: 0, background: 'none', padding: '4px 0', cursor: 'pointer', textAlign: 'left' }} onClick={() => setDrawer(r!)}>
                <span className={`badge ${r!.status === 'pass' ? 'pass' : 'fail'}`}>{r!.status === 'pass' ? 'fixed it' : 'still fails'}</span>
                <span className="small">{r!.label}</span>
                <span className="faint tiny mono">{r!.viewport}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <aside className="side">
        <RulesWarning scan={scan} findingId={finding.id} proposal={proposal} />
        <Exposures exp={scan.exposure[finding.id]} proposal={proposal} />
        <Approval scan={scan} finding={finding} proposal={proposal} agentState={agent?.state} onOpen={setDrawer} />
        <div className="panel">
          <div className="panel-head">
            <h3>Agent activity</h3>
            {agent?.model && <span className="chip mono">{agent.model}</span>}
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

/* ---------------- before / after ---------------- */

function BeforeAfter({ scanId, base, fail, onOpen }: { scanId: string; base: RunResult; fail: RunResult; onOpen: (r: RunResult) => void }) {
  const [pos, setPos] = useState(50);
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef(false);
  const vp = VP[fail.viewport];
  const step = fail.shotStep;
  const baseShot = base.shots.find((s) => s.step === step)?.file ?? [...base.shots].filter((s) => step === null || s.step <= step).sort((a, b) => b.step - a.step)[0]?.file ?? base.shot;
  const move = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    setPos(Math.max(0, Math.min(100, ((clientX - r.left) / r.width) * 100)));
  };
  useEffect(() => {
    const up = () => (drag.current = false);
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
  }, []);
  const mobile = fail.viewport === 'mobile';
  return (
    <div className="panel">
      <div className="panel-head">
        <h3>Before and after</h3>
        <span className="muted small">Step {(step ?? 0) + 1}: {fail.failedStepLabel}</span>
        <span className="spacer" />
        <button className="btn btn-ghost" style={{ height: 28 }} onClick={() => onOpen(fail)}>Open run</button>
      </div>
      <div className="panel-body">
        <div
          ref={ref}
          className="ba"
          style={{ aspectRatio: `${vp.w} / ${vp.h}`, maxWidth: mobile ? 360 : '100%' }}
          onPointerDown={(e) => { drag.current = true; move(e.clientX); }}
          onPointerMove={(e) => drag.current && move(e.clientX)}
        >
          <img src={shotUrl(scanId, fail.shot)} alt="Broken" />
          <div className="layer"><Boxes run={fail} /></div>
          {!fail.blocker?.blockerBox && fail.newSignals.some((x) => x.kind === 'blank' || x.kind === 'pageerror') && (
            <div className="crash">
              <b>{fail.newSignals.some((x) => x.kind === 'blank') ? 'The page went blank' : 'The page threw an error'}</b>
              <code>{fail.newSignals.find((x) => x.kind === 'pageerror')?.message ?? fail.newSignals[0]?.message}</code>
            </div>
          )}
          <div className="layer" style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}>
            <img src={shotUrl(scanId, baseShot)} alt="Baseline" />
          </div>
          <span className="tag l">Today’s flags · works</span>
          <span className="tag r">With the pair · broken</span>
          <div className="handle" style={{ left: `${pos}%` }}><div className="knob">⇆</div></div>
        </div>
        <div className="ba-legend">
          {fail.blocker?.blockerBox && <span><i style={{ background: '#f2555a' }} />{fail.blocker.blocker}</span>}
          {fail.blocker?.targetBox && <span><i style={{ background: '#ffd166' }} />{fail.blocker.target}, which the journey needs to click</span>}
          {!fail.blocker?.blockerBox && fail.newSignals.map((s) => <span key={s.key}><i style={{ background: '#f2555a' }} />{s.message.slice(0, 140)}</span>)}
        </div>
      </div>
    </div>
  );
}

/* ---------------- heatmap ---------------- */

function Heatmap({ scan, finding }: { scan: ScanState; finding: Finding }) {
  const vp = finding.viewports[0];
  const flags = (scan.discovery?.flags ?? []).filter((f) => scan.runs.some((r) => f.name in r.combo));
  const runs = scan.runs.filter((r) => r.viewport === vp && r.phase !== 'live');
  const [ga, gb] = Object.keys(finding.guilty);
  const fa = flags.find((f) => f.name === ga);
  const fb = flags.find((f) => f.name === gb);
  const explains = (r: RunResult) => scan.findings.find((f) => Object.entries(f.guilty).every(([k, v]) => r.combo[k] === v) && r.status === 'fail');

  const pairState = useMemo(() => {
    const out: Record<string, { state: 'bad' | 'other' | 'ok' | 'none'; n: number }> = {};
    for (const a of flags) for (const b of flags) {
      if (a.name >= b.name) continue;
      const key = [a.name, b.name].sort().join('|');
      const together = runs.filter((r) => r.combo[a.name] !== a.baseline && r.combo[b.name] !== b.baseline);
      const fset = new Set(Object.keys(finding.guilty));
      const isThis = fset.has(a.name) && fset.has(b.name) && fset.size === 2;
      const other = scan.findings.some((f) => f.id !== finding.id && Object.keys(f.guilty).length === 2 && f.guilty[a.name] !== undefined && f.guilty[b.name] !== undefined);
      out[key] = { state: isThis ? 'bad' : other ? 'other' : together.length ? 'ok' : 'none', n: together.length };
    }
    return out;
  }, [scan.runs, scan.findings, finding.id]);

  return (
    <div className="heat-wrap">
      <div>
        <p className="section-label">Flag pairs tested together</p>
        <table className="heat">
          <thead>
            <tr><th />{flags.slice(0, -1).map((f) => <th key={f.name} className="colh"><div>{f.name}</div></th>)}</tr>
          </thead>
          <tbody>
            {flags.slice(1).map((row, i) => (
              <tr key={row.name}>
                <th className="rowh">{row.name}</th>
                {flags.slice(0, -1).map((col, j) => {
                  if (j > i) return <td key={col.name} className="none" />;
                  const st = pairState[[row.name, col.name].sort().join('|')];
                  const cls = st?.state === 'bad' ? 'bad' : st?.state === 'other' ? 'bad' : st?.state === 'ok' ? 'ok' : '';
                  return <td key={col.name} className={cls} style={st?.state === 'other' ? { opacity: 0.35 } : undefined} title={`${row.name} × ${col.name}: ${st?.state === 'bad' ? 'this bug' : st?.state === 'other' ? 'another bug' : st?.n ? `${st.n} runs, all pass` : 'not changed together'}`}>{st?.state === 'bad' ? '✕' : ''}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {fa && fb && (
        <div>
          <p className="section-label">{fa.name} × {fb.name} on {vp}</p>
          <table className="heat vgrid">
            <thead><tr><th />{fb.options.map((o) => <th key={o.id}>{o.id}</th>)}</tr></thead>
            <tbody>
              {fa.options.map((oa) => (
                <tr key={oa.id}>
                  <th className="rowh">{oa.id}</th>
                  {fb.options.map((ob) => {
                    const rs = runs.filter((r) => r.combo[fa.name] === oa.id && r.combo[fb.name] === ob.id);
                    const bad = rs.some((r) => explains(r)?.id === finding.id);
                    const ok = !bad && rs.some((r) => r.status === 'pass');
                    return <td key={ob.id} className={bad ? 'bad' : ok ? 'ok' : ''} title={`${rs.length} runs`}>{bad ? 'fails' : ok ? 'pass' : '·'}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small" style={{ marginBottom: 0 }}>Only one cell of this grid breaks. Every other value pair completes the journey.</p>
        </div>
      )}
    </div>
  );
}

/* ---------------- live exposure ---------------- */

function Exposures({ exp, proposal }: { exp?: { before?: Exposure[]; after?: Exposure[] }; proposal?: Proposal }) {
  if (!exp?.before) return null;
  const after = proposal && ['rechecking', 'verified', 'not_fixed'].includes(proposal.status) ? exp.after : undefined;
  const total = (xs: Exposure[]) => xs.reduce((n, e) => n + e.exposed, 0);
  return (
    <div className="panel">
      <div className="panel-head">
        <h3>Who is affected right now</h3>
        <span className="spacer" />
        <span className="chip accent">live Flagsmith</span>
      </div>
      <div className="panel-body exposure">
        {exp.before.map((e) => {
          const a = after?.find((x) => x.viewport === e.viewport);
          return (
            <div key={e.viewport} className="stack" style={{ gap: 6 }}>
              <div className="expo-row">
                <span className="muted small">{e.viewport}</span>
                <div className="dots">{e.probes.map((p, i) => <i key={i} className={a ? (a.probes[i]?.exposed ? 'hit' : p.exposed ? 'fixed' : '') : p.exposed ? 'hit' : ''} />)}</div>
                <span className="mono small" style={{ color: (a ? a.exposed : e.exposed) ? 'var(--red)' : 'var(--green)' }}>{a ? `${e.exposed} → ${a.exposed}` : e.exposed} / {e.sampled}</span>
              </div>
            </div>
          );
        })}
        <div className="muted small">
          {after
            ? `${total(exp.before)} sample users had this combination before the fix; ${total(after)} have it now.`
            : `${total(exp.before)} of ${exp.before.reduce((n, e) => n + e.sampled, 0)} sample users get this exact combination from Flagsmith today, with the traits the app sends.`}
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
  const act = async (what: 'approve' | 'dismiss' | 'undo') => {
    if (!proposal) return;
    setBusy(true);
    try { await api(`/scans/${scan.id}/proposals/${proposal.id}/${what}`, {}); } catch (e: any) { alert(e.message); } finally { setBusy(false); }
  };
  const ask = async () => {
    setBusy(true);
    try { await api(`/scans/${scan.id}/findings/${finding.id}/investigate`, {}); } finally { setBusy(false); }
  };

  if (!proposal || proposal.status === 'dismissed') {
    return (
      <div className="approval">
        <div className="approval-head">
          <span className="section-label" style={{ margin: 0 }}>Proposed change</span>
          <h3>{agentState === 'running' ? 'The agent is investigating…' : proposal?.status === 'dismissed' ? 'Dismissed. Nothing was changed.' : 'No proposal yet'}</h3>
          <div className="muted small">The agent reads Flagsmith and re-runs the app, then stops here with one proposed change.</div>
        </div>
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
          {st === 'proposed' && <span className="badge warn">waiting for you</span>}
          {st === 'verified' && <span className="badge pass">verified fixed</span>}
          {st === 'undone' && <span className="badge plain">undone</span>}
          {(st === 'failed' || st === 'not_fixed') && <span className="badge fail">{st.replace('_', ' ')}</span>}
        </div>
        <h3>{proposal.title}</h3>
        {proposal.rationale && <div className="muted small">{proposal.rationale}</div>}
        <div className="row tiny" style={{ marginTop: 2 }}>
          {proposal.proposedBy?.kind === 'rules'
            ? <span className="badge warn">proposed by built-in rules, not the model</span>
            : proposal.proposedBy?.kind === 'model' && <span className="faint">proposed by <span className="mono">{proposal.proposedBy.model}</span></span>}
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
          <div className="boundary"><span>🔒</span><span><b>The agent cannot write to Flagsmith.</b> Approve sends exactly this change from FlagMatrix's server, then re-checks the app against live Flagsmith.</span></div>
          <div className="approval-actions">
            <button className="btn btn-approve" disabled={busy} onClick={() => act('approve')}>Approve and apply</button>
            <button className="btn" disabled={busy} onClick={() => act('dismiss')}>Dismiss</button>
          </div>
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
