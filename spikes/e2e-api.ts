// End-to-end through the server API: scan -> agent proposals -> approve F1 -> verified -> undo.
const API = 'http://127.0.0.1:4400/api';
const post = (p: string, body: unknown = {}) => fetch(API + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
const { id } = await post('/scans', { url: 'http://127.0.0.1:5173/' });
console.log('scan', id);
const res = await fetch(`${API}/scans/${id}/events`);
const reader = res.body!.getReader();
const dec = new TextDecoder();
let buf = '';
const proposals = new Map<string, any>();
let approved = false, undone = false;
const t0 = Date.now();
outer: while (Date.now() - t0 < 600000) {
  const { value, done } = await reader.read();
  if (done) break;
  buf += dec.decode(value);
  let i;
  while ((i = buf.indexOf('\n\n')) >= 0) {
    const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
    if (!chunk.startsWith('data: ')) continue;
    const e = JSON.parse(chunk.slice(6));
    const t = ((Date.now() - t0) / 1000).toFixed(0).padStart(4) + 's';
    if (e.type === 'status') console.log(t, '·', e.message);
    if (e.type === 'run-done' && e.run.status !== 'pass') console.log(t, 'FAIL', e.run.viewport, e.run.phase, e.run.label);
    if (e.type === 'run-done' && e.run.phase === 'live') console.log(t, 'LIVE', e.run.status, e.run.label, e.run.newSignals[0]?.message?.slice(0, 80) ?? '');
    if (e.type === 'finding') console.log(t, 'FINDING', e.finding.id, JSON.stringify(e.finding.guilty), e.finding.viewports);
    if (e.type === 'done') console.log(t, 'DONE', JSON.stringify(e.summary));
    if (e.type === 'error') { console.log(t, 'ERROR', e.message); break outer; }
    if (e.type === 'activity') console.log(t, `  [${e.entry.findingId} ${e.entry.source ?? ''}${e.entry.tool ? ' ' + e.entry.tool : ''}]`, e.entry.summary.slice(0, 200));
    if (e.type === 'agent-state') console.log(t, 'AGENT', e.findingId, e.state, e.model ?? '', e.message ?? '');
    if (e.type === 'exposure') console.log(t, 'EXPOSURE', e.findingId, e.when, e.exposure.map((x: any) => `${x.viewport} ${x.exposed}/${x.sampled}`).join(', '));
    if (e.type === 'proposal') {
      const p = e.proposal;
      console.log(t, 'PROPOSAL', p.id, p.status, p.title, JSON.stringify(p.changes), p.statusDetail ?? '');
      proposals.set(p.id, p);
      if (p.findingId === 'F1' && p.status === 'proposed' && !approved) { approved = true; console.log(t, '>> approving', p.id); await post(`/scans/${id}/proposals/${p.id}/approve`); }
      if (p.findingId === 'F1' && (p.status === 'verified' || p.status === 'not_fixed') && !undone) { undone = true; console.log(t, '>> undo', p.id); await post(`/scans/${id}/proposals/${p.id}/undo`); }
      if (p.status === 'undone') { console.log('explanation:', p.explanation, '\nrationale:', p.rationale); break outer; }
      if (p.status === 'failed') break outer;
    }
  }
}
process.exit(0);
