// Normal run through the API: both proposals must come from the model, with no rules fallback. Dismisses them (no Flagsmith write).
const API = 'http://127.0.0.1:4400/api';
const post = (p: string, b: unknown = {}) => fetch(API + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
const { id } = await post('/scans', { url: 'http://127.0.0.1:5173/' });
const res = await fetch(`${API}/scans/${id}/events`);
const reader = res.body!.getReader(); const dec = new TextDecoder(); let buf = '';
const proposals = new Map<string, any>(); let rulesSeen = false; const errors: string[] = [];
const t0 = Date.now();
while (Date.now() - t0 < 500000) {
  const { value, done } = await reader.read(); if (done) break;
  buf += dec.decode(value); let i;
  while ((i = buf.indexOf('\n\n')) >= 0) {
    const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
    if (!chunk.startsWith('data: ')) continue;
    const e = JSON.parse(chunk.slice(6));
    if (e.type === 'agent-state' && e.mode === 'rules') rulesSeen = true;
    if (e.type === 'activity' && e.entry.kind === 'error') errors.push(e.entry.summary);
    if (e.type === 'proposal' && e.proposal.status === 'proposed') proposals.set(e.proposal.findingId, e.proposal);
  }
  if (proposals.size >= 2) break;
}
for (const p of proposals.values()) { console.log(p.findingId, JSON.stringify(p.proposedBy), '|', p.title); await post(`/scans/${id}/proposals/${p.id}/dismiss`); }
console.log('rules fallback seen:', rulesSeen, '| error entries:', errors.length ? errors : 'none', `| ${((Date.now() - t0) / 1000).toFixed(0)} s`);
process.exit(0);
