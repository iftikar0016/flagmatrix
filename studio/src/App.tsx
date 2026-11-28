import { useEffect, useState } from 'react';
import { useScan } from './store';
import { Start } from './components/Start';
import { ScanView } from './components/ScanView';
import { Findings } from './components/Findings';
import { Logo } from './components/Logo';

type Route = { view: 'start' } | { view: 'scan'; id: string } | { view: 'findings'; id: string; finding?: string };

function parse(): Route {
  const p = location.hash.replace(/^#\/?/, '').split('/');
  if (p[0] === 'scan' && p[1]) return p[2] === 'findings' ? { view: 'findings', id: p[1], finding: p[3] } : { view: 'scan', id: p[1] };
  return { view: 'start' };
}
export const nav = (r: Route) => {
  location.hash = r.view === 'start' ? '/' : r.view === 'scan' ? `/scan/${r.id}` : `/scan/${r.id}/findings${r.finding ? '/' + r.finding : ''}`;
};

function useTheme() {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try { return (localStorage.getItem('fm-theme') as 'dark' | 'light') || 'dark'; } catch { return 'dark'; }
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('fm-theme', theme); } catch { /* private mode */ }
  }, [theme]);
  return [theme, setTheme] as const;
}

export default function App() {
  const [route, setRoute] = useState<Route>(parse);
  const [theme, setTheme] = useTheme();
  useEffect(() => {
    const on = () => setRoute(parse());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const scanId = route.view === 'start' ? null : route.id;
  const scan = useScan(scanId);
  const nFindings = scan.findings.length;
  const waiting = Object.values(scan.proposals).filter((p) => p.status === 'proposed').length;

  return (
    <>
      <header className="topbar">
        <button className="brand" onClick={() => nav({ view: 'start' })} aria-label="FlagMatrix home">
          <Logo />
          <span>Flag<span className="brand-2">Matrix</span></span>
        </button>
        {scanId && (
          <nav className="tabs">
            <button className={`tab ${route.view === 'scan' ? 'on' : ''}`} onClick={() => nav({ view: 'scan', id: scanId })}>
              <span className="lbl">Scan</span>
              <span className="count">{scan.runs.length}</span>
            </button>
            <button className={`tab ${route.view === 'findings' ? 'on' : ''}`} disabled={!nFindings} onClick={() => nav({ view: 'findings', id: scanId })}>
              <span className="lbl">Findings</span>
              <span className={`count ${nFindings ? 'red' : ''}`}>{nFindings}</span>
            </button>
            {waiting > 0 && <span className="badge warn">{waiting} need{waiting === 1 ? 's' : ''} approval</span>}
          </nav>
        )}
        <div className="spacer" />
        <span className="powered"><span className="faint">for</span> Flagsmith</span>
        <button className="icon-btn" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label="Toggle theme" title="Toggle theme">
          {theme === 'dark' ? '☀' : '☾'}
        </button>
      </header>
      {route.view === 'start' && <Start onStarted={(id) => nav({ view: 'scan', id })} />}
      {route.view === 'scan' && <ScanView scan={scan} onFindings={(f) => nav({ view: 'findings', id: route.id, finding: f })} />}
      {route.view === 'findings' && <Findings scan={scan} selected={route.finding} onSelect={(f) => nav({ view: 'findings', id: route.id, finding: f })} />}
    </>
  );
}
