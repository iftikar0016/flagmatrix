import { useEffect, useMemo, useState } from 'react';
import { api } from '../store';

interface Health {
  flagsmithAdmin: boolean;
  llm: { configured: boolean; model: string; fallback: string; baseUrl: string };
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
      <span className="eyebrow"><b>Flagsmith</b> Cross-flag testing with an agent that asks first</span>
      <h1>Each of your flags works alone.<br /><span className="muted">FlagMatrix tests them together.</span></h1>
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

      <div className="status-grid">
        <div className="status-tile">
          <div className="k">Flagsmith Management API</div>
          <div className="row"><span className={`dot ${health?.flagsmithAdmin ? 'ok' : 'no'}`} />{health?.flagsmithAdmin ? 'Connected: variants, segments, fixes' : 'No key: on/off scan only'}</div>
        </div>
        <div className="status-tile">
          <div className="k">Agent model</div>
          <div className="row"><span className={`dot ${health?.llm.configured ? 'ok' : 'no'}`} /><span className="mono">{health?.llm.configured ? health.llm.model : 'built-in rules'}</span></div>
          {health?.llm.configured && health.llm.fallback !== health.llm.model && <div className="faint tiny" style={{ marginTop: 2 }}>falls back to <span className="mono">{health.llm.fallback}</span></div>}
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
