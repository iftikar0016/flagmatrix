import { useEffect, useMemo, useState } from 'react';
import { api } from '../store';
import { prettyModel } from '../lib';

interface Health {
  flagsmithAdmin: boolean;
  llm: { configured: boolean; model: string };
  defaultUrl: string;
  defaultJourney: { name: string; steps: any[] };
}
interface FlagInfo { name: string; kind: string; values: string[]; baseline: string; description?: string | null }

const stepText = (s: any) =>
  'goto' in s ? `Open ${s.goto}` : 'click' in s ? `Click ${typeof s.click === 'string' ? s.click : s.click.name ?? s.click.text ?? s.click.selector}` : 'fill' in s ? `Fill ${s.fill.selector ?? s.fill.label ?? s.fill} with “${s.value}”` : `See “${s.expect}”`;

export function Start({ onStarted }: { onStarted: (id: string) => void }) {
  const [health, setHealth] = useState<Health | null>(null);
  const [url, setUrl] = useState('');
  const [journeyText, setJourneyText] = useState('');
  const [flags, setFlags] = useState<FlagInfo[] | null>(null);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [viewports, setViewports] = useState({ desktop: true, mobile: true });
  const [pageOnly, setPageOnly] = useState(false);
  const [contrast, setContrast] = useState(true);
  const [busy, setBusy] = useState<'scan' | 'detect' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Health>('/health').then((h) => {
      setHealth(h);
      setUrl((u) => u || h.defaultUrl);
      setJourneyText((j) => j || JSON.stringify(h.defaultJourney, null, 2));
    }).catch(() => setError('Cannot reach the FlagMatrix server on port 4400. Start it with npm run dev.'));
  }, []);

  const journey = useMemo(() => {
    try { return JSON.parse(journeyText); } catch { return null; }
  }, [journeyText]);

  const detect = async () => {
    setBusy('detect'); setError(null);
    try {
      const r = await api<{ flags: FlagInfo[] }>('/discover', { url });
      setFlags(r.flags);
    } catch (e: any) { setError(e.message); } finally { setBusy(null); }
  };

  const scan = async () => {
    if (!journey && !pageOnly) return setError('The journey is not valid JSON.');
    if (!viewports.desktop && !viewports.mobile) return setError('Pick at least one viewport.');
    if (flags && flags.length - excluded.size < 2) return setError('Pick at least two flags: FlagMatrix tests flags together.');
    setBusy('scan'); setError(null);
    try {
      const vps = Object.entries(viewports).filter(([, v]) => v).map(([k]) => k);
      const body: any = { url, journey, viewports: vps, pageOnly, contrast };
      if (flags) body.flags = flags.map((f) => f.name).filter((n) => !excluded.has(n));
      const { id } = await api<{ id: string }>('/scans', body);
      onStarted(id);
    } catch (e: any) { setError(e.message); setBusy(null); }
  };

  return (
    <main className="start">
      <div className="start-grid">
      <div className="start-copy">
      <span className="eyebrow"><b>Flagsmith</b> Cross-flag testing with an agent that asks first</span>
      <h1>Each of your flags works alone.<br /><span className="grad">FlagMatrix tests them together.</span></h1>
      <p className="lede">
        Paste your app's URL. FlagMatrix forces every risky combination of your Flagsmith flags in a real browser, walks your user journey, and shows you which two flags break it, who is affected right now, and a fix you approve.
      </p>

      <form className="url-box" onSubmit={(e) => { e.preventDefault(); void scan(); }}>
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://your-app.example.com" aria-label="App URL" spellCheck={false} />
        <button className="btn btn-primary btn-lg" disabled={!url || busy !== null || !health} type="submit">
          {busy === 'scan' ? 'Starting…' : 'Scan'}
        </button>
      </form>
      {error && <div className="err">{error}</div>}

      <div className="opts">
        <details className="opt">
          <summary>
            Journey <span className="chip">{pageOnly ? 'none: page checks only' : journey ? `${journey.name ?? 'journey'} · ${journey.steps?.length ?? 0} steps` : 'invalid JSON'}</span>
            <span className="chev">›</span>
          </summary>
          <div className="opt-body">
            <div className="flag-pick" style={{ marginBottom: 10 }}>
              <label><input type="checkbox" checked={pageOnly} onChange={() => setPageOnly((v) => !v)} />No journey: just load the page and run the page checks</label>
            </div>
            <p className="muted small" style={{ marginTop: 0 }}>The journey is the test. A combination passes only if every step completes, exactly as it does with today's flags.</p>
            {journey?.steps && (
              <ol className="steps-list" style={{ marginBottom: 12 }}>
                {journey.steps.map((s: any, i: number) => <li key={i}>{stepText(s)}</li>)}
              </ol>
            )}
            <textarea className="json" value={journeyText} onChange={(e) => setJourneyText(e.target.value)} spellCheck={false} aria-label="Journey JSON" />
          </div>
        </details>

        <details className="opt" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open && !flags && busy === null) void detect(); }}>
          <summary>
            Flags and viewports <span className="chip">{flags ? `${flags.length - excluded.size} of ${flags.length} flags` : 'all flags'} · {Object.values(viewports).filter(Boolean).length} viewports</span>
            <span className="chev">›</span>
          </summary>
          <div className="opt-body">
            {busy === 'detect' && <p className="muted small">Opening the app to find its flags…</p>}
            {flags && (
              <div className="flag-pick" style={{ marginBottom: 12 }}>
                {flags.map((f) => {
                  const off = excluded.has(f.name);
                  return (
                    <label key={f.name} className={off ? 'off' : ''} title={f.description ?? ''}>
                      <input type="checkbox" checked={!off} onChange={() => setExcluded((s) => { const n = new Set(s); off ? n.delete(f.name) : n.add(f.name); return n; })} />
                      {f.name} <span className="faint">{f.values.join(' · ')}</span>
                    </label>
                  );
                })}
              </div>
            )}
            <div className="flag-pick">
              {(['desktop', 'mobile'] as const).map((v) => (
                <label key={v}>
                  <input type="checkbox" checked={viewports[v]} onChange={() => setViewports((s) => ({ ...s, [v]: !s[v] }))} />
                  {v === 'desktop' ? 'Desktop 1440×900' : 'Mobile 390×844'}
                </label>
              ))}
              <label title="axe-core color-contrast; only violations that the baseline does not have">
                <input type="checkbox" checked={contrast} onChange={() => setContrast((v) => !v)} />
                Contrast check (axe-core)
              </label>
            </div>
            <p className="muted small" style={{ marginBottom: 0 }}>Up to 8 flags. Pairwise coverage tests every pair of flag values; bugs that need three flags at once can slip through.</p>
          </div>
        </details>
      </div>

      </div>
      <HeroArt />
      </div>

      <ol className="how">
        <li><span className="how-n">1</span><b>Force every pair</b><span>Pairwise combinations of your real flags in Chromium, desktop and mobile. Flags are mocked per run; analytics events are blocked.</span></li>
        <li><span className="how-n">2</span><b>Isolate the guilty pair</b><span>Flags are put back one at a time until only the two that break the journey are left, then the failure is reproduced twice.</span></li>
        <li><span className="how-n">3</span><b>Agent investigates</b><span>Claude reads Flagsmith through its MCP server, re-runs the app and checks who is affected live. It cannot write.</span></li>
        <li><span className="how-n">4</span><b>You approve</b><span>One click applies the exact change in Flagsmith, re-checks live users, and can be undone.</span></li>
      </ol>

      <div className="status-grid">
        <div className="status-tile">
          <div className="k">Flagsmith Management API</div>
          <div className="row"><span className={`dot ${health?.flagsmithAdmin ? 'ok' : 'no'}`} />{health?.flagsmithAdmin ? 'Connected: variants, segments, fixes' : 'No key: on/off scan only'}</div>
        </div>
        <div className="status-tile">
          <div className="k">Agent model</div>
          <div className="row"><span className={`dot ${health?.llm.configured ? 'ok' : 'no'}`} /><span>{health?.llm.configured ? prettyModel(health.llm.model) : 'built-in rules'}</span></div>
        </div>
        <div className="status-tile">
          <div className="k">Experiment data</div>
          <div className="row"><span className="dot ok" />Test events are blocked, never sent</div>
        </div>
      </div>
      <p className="note">
        FlagMatrix never writes to Flagsmith on its own. The agent can read and investigate; it stops at a proposal. Only your Approve changes a flag, and FlagMatrix then re-checks against live Flagsmith.
      </p>
    </main>
  );
}

/** Decorative: a flag matrix filling in, with one pair that fails. */
function HeroArt() {
  const n = 9;
  const bad = [6, 2];
  return (
    <div className="hero-art" aria-hidden="true">
      <div className="hero-grid" style={{ gridTemplateColumns: `repeat(${n}, 1fr)` }}>
        {Array.from({ length: n * n }, (_, i) => {
          const r = Math.floor(i / n), c = i % n;
          const diag = r === c;
          const isBad = (r === bad[0] && c === bad[1]) || (r === bad[1] && c === bad[0]);
          return <i key={i} className={diag ? 'diag' : isBad ? 'bad' : 'ok'} style={{ animationDelay: `${(r + c) * 70}ms` }} />;
        })}
      </div>
      <div className="hero-callout">
        <span className="hc-tag">example finding</span>
        <span className="chip red"><b>promo_banner</b>=tall</span>
        <span className="plus">+</span>
        <span className="chip red"><b>sticky_checkout_bar</b>=on</span>
        <div className="hc-line">Each passes alone. Together the banner covers “Pay now” on mobile.</div>
      </div>
    </div>
  );
}
