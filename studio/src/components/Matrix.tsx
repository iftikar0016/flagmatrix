import { useMemo, useState } from 'react';
import type { FlagDef } from '../../../engine/src/types';
import type { Finding, RunResult, ScanState, Viewport } from '../store';
import { latestProposal } from '../lib';

type CellState = 'none' | 'ok' | 'suspect' | 'bad';
interface Val { flag: string; value: string; group: number; baseline: boolean }
interface Cell { state: CellState; runs: RunResult[]; finding?: Finding }

const CELL = 24;
const GAP = 4;
const STEP = CELL + GAP;
const GROUP_GAP = 10;
const LEFT = 232;
const TOP = 150;

/** Flags that this scan actually varies. */
export function scannedFlags(scan: ScanState): FlagDef[] {
  const all = scan.discovery?.flags ?? [];
  const seen = new Set<string>();
  for (const r of [...scan.runs, ...Object.values(scan.running)]) for (const k of Object.keys(r.combo)) seen.add(k);
  return seen.size ? all.filter((f) => seen.has(f.name)) : all.slice(0, 8);
}

function cellFor(scan: ScanState, vp: Viewport, a: Val, b: Val): Cell {
  const runs = scan.runs.filter((r) => r.viewport === vp && r.phase !== 'live' && r.combo[a.flag] === a.value && r.combo[b.flag] === b.value);
  const finding = scan.findings.find((f) => f.viewports.includes(vp) && Object.keys(f.guilty).length === 2 && f.guilty[a.flag] === a.value && f.guilty[b.flag] === b.value);
  if (finding) return { state: 'bad', runs, finding };
  if (runs.some((r) => r.status === 'pass')) return { state: 'ok', runs };
  if (runs.some((r) => r.status === 'fail')) return { state: 'suspect', runs };
  return { state: 'none', runs };
}

/**
 * Every pair of flag values as one cell. Desktop below the diagonal, mobile above it.
 * Cells fill in as runs finish; a pair that only ever appears in failing runs turns amber;
 * a pair the scan proved guilty turns red.
 */
export function Matrix({ scan, onCell }: { scan: ScanState; onCell: (c: { finding?: Finding; run?: RunResult }) => void }) {
  const done = !!scan.summary;
  const [hover, setHover] = useState<{ r: number; c: number } | null>(null);
  const flags = scannedFlags(scan);
  const vps = scan.plan?.viewports ?? ['desktop', 'mobile'];
  const lower: Viewport = vps.includes('desktop') ? 'desktop' : vps[0];
  const upper: Viewport | null = vps.length > 1 ? (lower === 'desktop' ? 'mobile' : 'desktop') : null;

  const vals: Val[] = useMemo(
    () => flags.flatMap((f, g) => f.options.map((o) => ({ flag: f.name, value: o.id, group: g, baseline: o.id === f.baseline }))),
    [flags.map((f) => f.name).join()],
  );
  const pos = useMemo(() => {
    const p: number[] = [];
    let x = 0;
    vals.forEach((v, i) => {
      if (i > 0 && v.group !== vals[i - 1].group) x += GROUP_GAP;
      p.push(x);
      x += STEP;
    });
    return { p, size: x - GAP };
  }, [vals]);

  const last = scan.runs[scan.runs.length - 1];
  const cells = useMemo(() => {
    const out: (Cell & { vp: Viewport; ping: boolean })[][] = [];
    for (let r = 0; r < vals.length; r++) {
      out[r] = [];
      for (let c = 0; c < vals.length; c++) {
        const a = vals[r], b = vals[c];
        if (a.group === b.group) continue;
        const vp = r > c ? lower : upper;
        if (!vp) continue;
        const cell = cellFor(scan, vp, a, b);
        out[r][c] = { ...cell, vp, ping: !!last && last.viewport === vp && last.phase !== 'live' && last.combo[a.flag] === a.value && last.combo[b.flag] === b.value };
      }
    }
    return out;
  }, [scan.runs, scan.findings, vals, lower, upper]);

  const pairs = useMemo(() => {
    let total = 0, covered = 0;
    for (let r = 0; r < vals.length; r++) for (let c = 0; c < vals.length; c++) {
      const cell = cells[r]?.[c];
      if (!cell) continue;
      total++;
      if (cell.state !== 'none') covered++;
    }
    return { total, covered };
  }, [cells, vals]);

  const W = LEFT + pos.size + 16;
  const H = TOP + pos.size + 8;
  const groups = flags.map((f, g) => {
    const idx = vals.map((v, i) => (v.group === g ? i : -1)).filter((i) => i >= 0);
    return { name: f.name, start: pos.p[idx[0]], end: pos.p[idx[idx.length - 1]] + CELL };
  });
  const h = hover ? cells[hover.r]?.[hover.c] : null;
  const hv = hover ? [vals[hover.r], vals[hover.c]] : null;

  if (!flags.length) return <div className="matrix-empty">Finding the app’s flags…</div>;

  return (
    <div className="matrix">
      <svg viewBox={`0 0 ${W} ${H}`} className="matrix-svg" role="img" aria-label={`Flag value pairs: ${pairs.covered} of ${pairs.total} covered`} onMouseLeave={() => setHover(null)}>
        <defs>
          <pattern id="hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="5" height="5" className="hatch-bg" />
            <line x1="0" y1="0" x2="0" y2="5" className="hatch-line" />
          </pattern>
          <filter id="glow" x="-80%" y="-80%" width="260%" height="260%">
            <feGaussianBlur stdDeviation="5" result="b" />
            <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
        </defs>

        {/* column labels: flag names at an angle, values upright */}
        {groups.map((g, i) => (
          <g key={g.name} className={`m-group ${hv && (hv[1].group === i || hv[0].group === i) ? 'on' : ''}`}>
            <line x1={LEFT + g.start} x2={LEFT + g.end} y1={TOP - 68} y2={TOP - 68} className="m-bracket" />
            <text transform={`translate(${LEFT + g.start + 2}, ${TOP - 75}) rotate(-32)`} className="m-flag">{g.name}</text>
          </g>
        ))}
        {vals.map((v, i) => (
          <text key={`c${i}`} transform={`translate(${LEFT + pos.p[i] + CELL / 2 + 4}, ${TOP - 8}) rotate(-90)`} className={`m-val ${v.baseline ? 'base' : ''} ${hover?.c === i || hover?.r === i ? 'on' : ''}`}>{v.value}</text>
        ))}
        {/* row labels */}
        {groups.map((g, i) => (
          <text key={g.name} x={LEFT - 76} y={TOP + (g.start + g.end) / 2 + 4} textAnchor="end" className={`m-flag ${hv && (hv[0].group === i || hv[1].group === i) ? 'on' : ''}`}>{g.name}</text>
        ))}
        {vals.map((v, i) => (
          <text key={`r${i}`} x={LEFT - 10} y={TOP + pos.p[i] + CELL / 2 + 4} textAnchor="end" className={`m-val ${v.baseline ? 'base' : ''} ${hover?.r === i || hover?.c === i ? 'on' : ''}`}>{v.value}</text>
        ))}

        {/* diagonal: a flag paired with itself */}
        {groups.map((g) => (
          <rect key={g.name} x={LEFT + g.start} y={TOP + g.start} width={g.end - g.start} height={g.end - g.start} rx="6" className="m-diag" />
        ))}
        {upper && <line x1={LEFT - 4} y1={TOP - 4} x2={LEFT + pos.size + 4} y2={TOP + pos.size + 4} className="m-diagline" />}

        {/* hover crosshair */}
        {hover && (
          <>
            <rect x={LEFT + pos.p[hover.c] - 2} y={TOP - 2} width={CELL + 4} height={pos.size + 4} rx="7" className="m-cross" />
            <rect x={LEFT - 2} y={TOP + pos.p[hover.r] - 2} width={pos.size + 4} height={CELL + 4} rx="7" className="m-cross" />
          </>
        )}

        {cells.map((row, r) => row.map((cell, c) => cell && (
          <g key={`${r}-${c}-${cell.ping ? last?.id : ''}`} transform={`translate(${LEFT + pos.p[c]}, ${TOP + pos.p[r]})`}
            className={`m-cell ${cell.state} ${cell.ping ? 'ping' : ''} ${cell.finding && latestProposal(scan, cell.finding.id)?.status === 'verified' ? 'fixed' : ''}`}
            onMouseEnter={() => setHover({ r, c })}
            onClick={() => onCell({ finding: cell.finding, run: cell.runs.find((x) => x.status === 'fail') ?? cell.runs[0] })}
          >
            <rect width={CELL} height={CELL} rx="5" className="m-rect" filter={cell.state === 'bad' ? 'url(#glow)' : undefined} />
            {cell.state === 'bad' && <text x={CELL / 2} y={CELL / 2 + 3.5} textAnchor="middle" className="m-tag">{latestProposal(scan, cell.finding!.id)?.status === 'verified' ? '✓' : cell.finding!.id}</text>}
          </g>
        )))}

      </svg>

      <div className="matrix-foot">
        <div className="matrix-readout">
          {h && hv ? (
            <>
              <span className="chip"><b>{hv[0].flag}</b>={hv[0].value}</span>
              <span className="faint">×</span>
              <span className="chip"><b>{hv[1].flag}</b>={hv[1].value}</span>
              <span className="muted">on {h.vp}:</span>
              <span className={`readout-state ${h.state}`}>
                {h.state === 'bad' ? (latestProposal(scan, h.finding!.id)?.status === 'verified' ? `broke the journey (${h.finding!.id}), fixed in Flagsmith` : `breaks the journey (${h.finding!.id})`) : h.state === 'ok' ? `${h.runs.length} run${h.runs.length > 1 ? 's' : ''}, passes` : h.state === 'suspect' ? (done ? 'only tested in runs that failed for another reason' : 'only seen in failing runs so far') : 'not tested yet'}
              </span>
            </>
          ) : (
            <span className="muted">
              <b className="ink">{pairs.covered}</b> of <b className="ink">{pairs.total}</b> flag-value pairs tested{upper ? <>: {lower} below the diagonal, {upper} above it</> : null}. Hover a cell.
            </span>
          )}
        </div>
        <div className="matrix-legend">
          {upper && <span className="vpkey"><b>◣</b>{lower}</span>}
          {upper && <span className="vpkey"><b>◥</b>{upper}</span>}
          <span><i className="lg none" />not yet</span>
          <span><i className="lg ok" />passes</span>
          <span><i className="lg suspect" />{done ? 'masked by another bug' : 'suspect'}</span>
          <span><i className="lg bad" />guilty pair</span>
          {scan.findings.some((f) => latestProposal(scan, f.id)?.status === 'verified') && <span><i className="lg fixed" />fixed</span>}
        </div>
      </div>
    </div>
  );
}
