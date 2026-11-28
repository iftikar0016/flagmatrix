import path from 'node:path';
import type { Response } from 'express';
import { Scanner, type Exposure, type Finding, type Journey, type RunResult, type ScanEvent, type Viewport } from '@flagmatrix/engine';
import type { Proposal } from './fixes.js';

export interface ActivityEntry {
  at: string;
  findingId: string;
  kind: 'note' | 'tool' | 'error' | 'model' | 'proposal';
  source?: 'flagsmith-mcp' | 'flagsmith-api' | 'flagmatrix' | 'model' | 'rules';
  tool?: string;
  args?: unknown;
  summary: string;
  ms?: number;
}

export type ServerEvent =
  | ScanEvent
  | { type: 'activity'; entry: ActivityEntry }
  | { type: 'agent-state'; findingId: string; state: 'idle' | 'running' | 'proposed' | 'failed'; model?: string; message?: string; mode?: 'model' | 'rules'; reason?: string }
  | { type: 'exposure'; findingId: string; exposure: Exposure[]; when: 'before' | 'after' }
  | { type: 'proposal'; proposal: Proposal };

export class Session {
  readonly events: ServerEvent[] = [];
  private subs = new Set<Response>();
  readonly scanner: Scanner;
  readonly proposals = new Map<string, Proposal>();
  readonly exposure = new Map<string, Exposure[]>();
  readonly agentBusy = new Set<string>();
  done = false;
  failed: string | null = null;
  readonly createdAt = new Date().toISOString();
  readonly outDir: string;

  constructor(readonly id: string, readonly url: string, readonly journey: Journey, opts: { flags?: string[]; viewports?: Viewport[]; outRoot: string; contrast?: boolean }) {
    this.outDir = path.join(opts.outRoot, id);
    this.scanner = new Scanner(
      {
        url, journey, flags: opts.flags, viewports: opts.viewports, concurrency: 4, checks: { contrast: opts.contrast ?? true },
        outDir: this.outDir,
        flagsmithApiKey: process.env.FLAGSMITH_API_KEY || undefined,
        flagsmithApiUrl: process.env.FLAGSMITH_API_URL || undefined,
      },
      (e) => this.push(e),
      id,
    );
  }

  get shotsDir() {
    return path.join(this.outDir, 'shots');
  }

  push(e: ServerEvent) {
    this.events.push(e);
    const line = `data: ${JSON.stringify(e)}\n\n`;
    for (const s of this.subs) s.write(line);
  }

  subscribe(res: Response) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    for (const e of this.events) res.write(`data: ${JSON.stringify(e)}\n\n`);
    this.subs.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 15000);
    res.on('close', () => {
      clearInterval(ping);
      this.subs.delete(res);
    });
  }

  activity(entry: Omit<ActivityEntry, 'at'>) {
    this.push({ type: 'activity', entry: { at: new Date().toISOString(), ...entry } });
  }

  finding(id: string): Finding {
    const f = this.scanner.findings.find((x) => x.id === id);
    if (!f) throw new Error(`No finding ${id}`);
    return f;
  }

  run(id: string): RunResult | undefined {
    return this.scanner.runs.find((r) => r.id === id);
  }
}
