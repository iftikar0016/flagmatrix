// Zero-config scan through the API: no journey, page checks only.
const API = 'http://127.0.0.1:4400/api';
const { id } = await fetch(API + '/scans', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: 'http://127.0.0.1:5173/', pageOnly: true }) }).then((r) => r.json());
const res = await fetch(`${API}/scans/${id}/events`);
const reader = res.body!.getReader(); const dec = new TextDecoder(); let buf = '';
for (;;) {
  const { value, done } = await reader.read(); if (done) break;
  buf += dec.decode(value); let i;
  while ((i = buf.indexOf('\n\n')) >= 0) {
    const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
    if (!chunk.startsWith('data: ')) continue;
    const e = JSON.parse(chunk.slice(6));
    if (e.type === 'run-done' && e.run.status !== 'pass') console.log('FAIL', e.run.label, e.run.newSignals.map((s: any) => s.message));
    if (e.type === 'error') { console.log('ERROR', e.message); process.exit(1); }
    if (e.type === 'done') { console.log('DONE', JSON.stringify(e.summary)); process.exit(0); }
  }
}
