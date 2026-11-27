import type { RunResult } from '../store';

export const VP = { desktop: { w: 1440, h: 900 }, mobile: { w: 390, h: 844 } } as const;

/** Red box on the element that blocked the click, dashed outline on the element we tried to click. */
export function Boxes({ run }: { run: RunResult }) {
  const vp = VP[run.viewport];
  const b = run.blocker;
  if (!b?.targetBox && !b?.blockerBox) return null;
  const pad = 3;
  return (
    <svg viewBox={`0 0 ${vp.w} ${vp.h}`} preserveAspectRatio="xMidYMid meet">
      {b.blockerBox && (
        <>
          <rect x={b.blockerBox.x + 2} y={b.blockerBox.y + 2} width={b.blockerBox.width - 4} height={b.blockerBox.height - 4} fill="rgba(242,85,90,0.16)" stroke="#f2555a" strokeWidth={run.viewport === 'mobile' ? 4 : 5} rx="10" />
          <g transform={`translate(${b.blockerBox.x + 10}, ${Math.max(28, b.blockerBox.y - 10)})`}>
            <rect x="-2" y={run.viewport === 'mobile' ? -24 : -30} width={run.viewport === 'mobile' ? 132 : 170} height={run.viewport === 'mobile' ? 30 : 38} rx="6" fill="#f2555a" />
            <text x="8" y={run.viewport === 'mobile' ? -4 : -5} fill="#fff" fontSize={run.viewport === 'mobile' ? 16 : 21} fontFamily="Geist, sans-serif" fontWeight="600">covers the target</text>
          </g>
        </>
      )}
      {b.targetBox && (
        <rect x={b.targetBox.x - pad} y={b.targetBox.y - pad} width={b.targetBox.width + pad * 2} height={b.targetBox.height + pad * 2} fill="none" stroke="#ffd166" strokeWidth="3" strokeDasharray="8 6" rx="8" />
      )}
    </svg>
  );
}
