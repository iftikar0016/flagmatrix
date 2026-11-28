import type { ReactNode } from 'react';
import type { Box, RunResult } from '../store';

export const VP = { desktop: { w: 1440, h: 900 }, mobile: { w: 390, h: 844 } } as const;

/** Red box on the element that blocked the click, dashed outline on the element we tried to click. */
export function Boxes({ run, label = true, only }: { run: RunResult; label?: boolean; only?: 'target' }) {
  const vp = VP[run.viewport];
  const b = run.blocker;
  if (!b?.targetBox && !b?.blockerBox) return null;
  const m = run.viewport === 'mobile';
  const pad = 4;
  return (
    <svg className="boxes" viewBox={`0 0 ${vp.w} ${vp.h}`} preserveAspectRatio="none">
      {b.blockerBox && only !== 'target' && (
        <>
          <rect className="blocker-fill" x={b.blockerBox.x + 2} y={b.blockerBox.y + 2} width={b.blockerBox.width - 4} height={b.blockerBox.height - 4} fill="rgba(255,77,94,0.18)" stroke="#ff4d5e" strokeWidth={m ? 3 : 5} rx="10" />
          {label && (
            <g transform={`translate(${b.blockerBox.x + (m ? 10 : 14)}, ${Math.max(m ? 26 : 34, b.blockerBox.y - 8)})`}>
              <rect x="-2" y={m ? -20 : -30} width={m ? 136 : 196} height={m ? 26 : 38} rx="6" fill="#ff4d5e" />
              <text x="7" y={m ? -2 : -5} fill="#fff" fontSize={m ? 13.5 : 20} fontFamily="Geist, sans-serif" fontWeight="600" textLength={m ? 118 : 172} lengthAdjust="spacingAndGlyphs">covers the target</text>
            </g>
          )}
        </>
      )}
      {b.targetBox && (
        <rect className="target-ring" x={b.targetBox.x - pad} y={b.targetBox.y - pad} width={b.targetBox.width + pad * 2} height={b.targetBox.height + pad * 2} fill="none" stroke="#ffd166" strokeWidth={m ? 2.5 : 3} strokeDasharray="7 5" rx="9" />
      )}
    </svg>
  );
}

/**
 * A screenshot of one viewport, optionally cropped to `region` (in viewport pixels).
 * The crop keeps overlays aligned because the image and the SVG move together.
 */
export function ShotView({ src, viewport, region, boxes, boxLabel = true, only, className = '', children }: {
  src: string | null;
  viewport: RunResult['viewport'];
  region?: Box | null;
  boxes?: RunResult | null;
  boxLabel?: boolean;
  only?: 'target';
  className?: string;
  children?: ReactNode;
}) {
  const vp = VP[viewport];
  const r = region ?? { x: 0, y: 0, width: vp.w, height: vp.h };
  const inner = {
    width: `${(vp.w / r.width) * 100}%`,
    height: `${(vp.h / r.height) * 100}%`,
    left: `${(-r.x / r.width) * 100}%`,
    top: `${(-r.y / r.height) * 100}%`,
  };
  return (
    <div className={`shotview ${className}`} style={{ aspectRatio: `${r.width} / ${r.height}` }}>
      <div className="shotview-inner" style={inner}>
        {src ? <img src={src} alt="" draggable={false} /> : <div className="skeleton" />}
        {boxes && <Boxes run={boxes} label={boxLabel} only={only} />}
      </div>
      {children}
    </div>
  );
}
