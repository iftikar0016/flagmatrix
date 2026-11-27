import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { chromium } from 'playwright';
import { discover, loadEnv, type Journey, type Viewport } from '@flagmatrix/engine';
import { investigate } from './agent.js';
import { approve, undo } from './apply.js';
import { Session } from './session.js';

loadEnv();
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const OUT = path.join(root, 'runs', 'studio');
const PORT = Number(process.env.FLAGMATRIX_PORT || 4400);
const DEFAULT_JOURNEY: Journey = JSON.parse(fs.readFileSync(path.join(root, 'journeys/demo-shop.json'), 'utf8'));

const sessions = new Map<string, Session>();
const app = express();
app.use(express.json({ limit: '1mb' }));

const get = (id: string) => {
  const s = sessions.get(id);
  if (!s) throw Object.assign(new Error('Unknown scan'), { status: 404 });
  return s;
};
const wrap = (fn: (req: express.Request, res: express.Response) => Promise<unknown> | unknown) => async (req: express.Request, res: express.Response) => {
  try {
    const out = await fn(req, res);
    if (out !== undefined && !res.headersSent) res.json(out);
  } catch (e: any) {
    if (!res.headersSent) res.status(e.status ?? 400).json({ error: e.message });
  }
};

app.get('/api/health', wrap(() => ({
  flagsmithAdmin: !!process.env.FLAGSMITH_API_KEY,
  llm: { configured: !!process.env.LLM_API_KEY, model: process.env.LLM_MODEL || 'openai/gpt-oss-120b', fallback: process.env.LLM_FALLBACK_MODEL || 'openai/gpt-oss-120b', baseUrl: process.env.LLM_BASE_URL || 'https://api.groq.com/openai/v1' },
  defaultUrl: process.env.DEMO_SHOP_URL || 'http://127.0.0.1:5173/',
  defaultJourney: DEFAULT_JOURNEY,
})));

/** Quick look at the app before scanning, so the start screen can list flags to include. */
app.post('/api/discover', wrap(async (req) => {
  const browser = await chromium.launch();
  try {
    const d = await discover(browser, String(req.body.url), ['desktop'], process.env.FLAGSMITH_API_KEY, process.env.FLAGSMITH_API_URL);
    return { flags: d.flags.map((f) => ({ name: f.name, kind: f.kind, values: f.options.map((o) => o.id), baseline: f.baseline, description: f.description })), identifies: d.identifies, host: new URL(d.flagsApiBase).host };
  } finally {
    await browser.close();
  }
}));

app.post('/api/scans', wrap((req) => {
  const url = String(req.body.url || '').trim();
  if (!/^https?:\/\//.test(url)) throw new Error('Enter the app URL, starting with http:// or https://');
  // Zero-config mode: no journey, just load the page and run the page-level checks.
  const journey: Journey = req.body.pageOnly ? { name: 'Load the page', steps: [{ goto: '' }] } : req.body.journey ?? DEFAULT_JOURNEY;
  if (!Array.isArray(journey.steps) || !journey.steps.length) throw new Error('The journey needs at least one step');
  const id = `scan-${Date.now().toString(36)}`;
  const s = new Session(id, url, journey, { flags: req.body.flags, viewports: req.body.viewports as Viewport[] | undefined, outRoot: OUT, contrast: req.body.contrast !== false });
  sessions.set(id, s);
  s.scanner
    .start()
    .then(async () => {
      s.done = true;
      // The agent investigates each finding on its own, then stops and waits for a person.
      await Promise.all(s.scanner.findings.map((f) => investigate(s, f.id)));
    })
    .catch((e) => {
      s.failed = e.message;
      s.push({ type: 'error', message: e.message });
    });
  return { id };
}));

app.get('/api/scans', wrap(() => [...sessions.values()].map((s) => ({ id: s.id, url: s.url, createdAt: s.createdAt, done: s.done, failed: s.failed, findings: s.scanner.findings.length }))));
app.get('/api/scans/:id/events', (req, res) => {
  try {
    get(req.params.id).subscribe(res);
  } catch (e: any) {
    res.status(404).json({ error: e.message });
  }
});
app.get('/api/scans/:id/shots/:file', (req, res) => {
  try {
    const s = get(req.params.id);
    const file = path.basename(req.params.file);
    res.sendFile(path.join(s.shotsDir, file), { maxAge: '1h' });
  } catch (e: any) {
    res.status(404).end();
  }
});
app.post('/api/scans/:id/findings/:fid/investigate', wrap((req) => {
  const s = get(req.params.id);
  s.finding(req.params.fid);
  void investigate(s, req.params.fid);
  return { ok: true };
}));
app.post('/api/scans/:id/proposals/:pid/approve', wrap((req) => {
  const s = get(req.params.id);
  // Approve carries only the proposal id: the server writes exactly the change it showed, nothing else.
  void approve(s, req.params.pid).catch((e) => s.activity({ findingId: s.proposals.get(req.params.pid)?.findingId ?? '', kind: 'error', summary: e.message }));
  return { ok: true };
}));
app.post('/api/scans/:id/proposals/:pid/dismiss', wrap((req) => {
  const s = get(req.params.id);
  const p = s.proposals.get(req.params.pid);
  if (!p || p.status !== 'proposed') throw new Error('Nothing to dismiss');
  p.status = 'dismissed';
  p.statusDetail = 'Dismissed. Nothing was changed in Flagsmith.';
  s.push({ type: 'proposal', proposal: p });
  return { ok: true };
}));
app.post('/api/scans/:id/proposals/:pid/undo', wrap(async (req) => {
  const s = get(req.params.id);
  await undo(s, req.params.pid);
  return { ok: true };
}));

// Production: serve the built Studio.
const studioDist = path.join(root, 'studio', 'dist');
if (fs.existsSync(studioDist)) {
  app.use(express.static(studioDist));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(studioDist, 'index.html')));
}

app.listen(PORT, '127.0.0.1', () => console.log(`FlagMatrix server on http://127.0.0.1:${PORT}`));
