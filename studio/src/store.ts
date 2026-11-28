import { useEffect, useReducer } from 'react';
import type { Box, Discovery, ExperimentReport, Finding, RunResult, RunSpec, ScanSummary, Viewport } from '../../engine/src/types';
import type { Exposure } from '../../engine/src/live';
import type { Proposal } from '../../server/src/fixes';
import type { ActivityEntry, ServerEvent } from '../../server/src/session';

export type { Box, ExperimentReport, Discovery, Exposure, Finding, RunResult, RunSpec, ScanSummary, Viewport, Proposal, ActivityEntry };

export interface Plan { total: number; pairwise: number; singles: number; runs: number; viewports: Viewport[] }

export interface ScanState {
  id: string;
  connected: boolean;
  status: string[];
  discovery: Discovery | null;
  plan: Plan | null;
  running: Record<string, RunSpec>;
  runs: RunResult[];
  findings: Finding[];
  summary: ScanSummary | null;
  experiment: ExperimentReport | null;
  error: string | null;
  activity: Record<string, ActivityEntry[]>;
  agent: Record<string, { state: string; model?: string; message?: string; mode?: 'model' | 'rules'; reason?: string }>;
  exposure: Record<string, { before?: Exposure[]; after?: Exposure[] }>;
  proposals: Record<string, Proposal>;
}

const initial = (id: string): ScanState => ({
  id, connected: false, status: [], discovery: null, plan: null, running: {}, runs: [], findings: [], summary: null, experiment: null, error: null,
  activity: {}, agent: {}, exposure: {}, proposals: {},
});

type Action = ServerEvent | { type: 'connected' } | { type: 'reset'; id: string };

function reduce(s: ScanState, e: Action): ScanState {
  switch (e.type) {
    case 'reset': return initial(e.id);
    case 'connected': return { ...s, connected: true };
    case 'status': return { ...s, status: [...s.status, e.message] };
    case 'discovered': return { ...s, discovery: e.discovery, plan: e.plan };
    case 'run-start': return { ...s, running: { ...s.running, [e.run.id]: e.run } };
    case 'run-done': {
      const { [e.run.id]: _, ...running } = s.running;
      return { ...s, running, runs: [...s.runs.filter((r) => r.id !== e.run.id), e.run] };
    }
    case 'finding': return { ...s, findings: [...s.findings.filter((f) => f.id !== e.finding.id), e.finding] };
    case 'done': return { ...s, summary: e.summary };
    case 'experiment-check': return { ...s, experiment: e.report };
    case 'error': return { ...s, error: e.message };
    case 'activity': {
      const list = s.activity[e.entry.findingId] ?? [];
      return { ...s, activity: { ...s.activity, [e.entry.findingId]: [...list, e.entry] } };
    }
    case 'agent-state': return { ...s, agent: { ...s.agent, [e.findingId]: { state: e.state, model: e.model, message: e.message, mode: e.mode, reason: e.reason } } };
    case 'exposure': return { ...s, exposure: { ...s.exposure, [e.findingId]: { ...s.exposure[e.findingId], [e.when]: e.exposure } } };
    case 'proposal': return { ...s, proposals: { ...s.proposals, [e.proposal.id]: e.proposal } };
    default: return s;
  }
}

export function useScan(id: string | null) {
  const [state, dispatch] = useReducer(reduce, initial(id ?? ''));
  useEffect(() => {
    if (!id) return;
    dispatch({ type: 'reset', id });
    const es = new EventSource(`/api/scans/${id}/events`);
    // The server replays every event to each new connection, so a reconnect starts from a clean state.
    es.onopen = () => { dispatch({ type: 'reset', id }); dispatch({ type: 'connected' }); };
    es.onmessage = (m) => dispatch(JSON.parse(m.data));
    es.onerror = () => {
      if (es.readyState === EventSource.CLOSED) {
        dispatch({ type: 'error', message: 'This scan is not on the server any more (it was restarted). Start a new scan.' });
      }
    };
    return () => es.close();
  }, [id]);
  return state;
}

export const shotUrl = (scanId: string, file: string | null | undefined) => (file ? `/api/scans/${scanId}/shots/${file}` : '');

export async function api<T = any>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? res.statusText);
  return json;
}

export const changedFlags = (run: { combo: Record<string, string> }, discovery: Discovery | null) => {
  if (!discovery) return [] as [string, string][];
  return Object.entries(run.combo).filter(([k, v]) => discovery.flags.find((f) => f.name === k)?.baseline !== v);
};
