import { FlagsmithAdmin, sampleExposure, type Exposure, type Finding, type Viewport } from '@flagmatrix/engine';
import { buildChange, diffLines, titleFor, type BuildContext, type FixRequest, type Proposal } from './fixes.js';
import type { Session } from './session.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ctxCache = new WeakMap<Session, Promise<BuildContext & { environmentName: string }>>();

export function adminClient() {
  if (!process.env.FLAGSMITH_API_KEY) throw new Error('No FLAGSMITH_API_KEY: FlagMatrix can scan, but cannot read variants or apply fixes.');
  return new FlagsmithAdmin(process.env.FLAGSMITH_API_KEY, process.env.FLAGSMITH_API_URL || undefined);
}

export function buildContext(s: Session) {
  let p = ctxCache.get(s);
  if (!p) {
    p = (async () => {
      const admin = adminClient();
      const env = await admin.environment(s.scanner.discovery.environmentKey);
      const segments = await admin.segments(env.project);
      return { admin, discovery: s.scanner.discovery, flags: s.scanner.flags, projectId: env.project, segments, environmentName: env.name };
    })();
    p.catch(() => ctxCache.delete(s));
    ctxCache.set(s, p);
  }
  return p;
}

/**
 * Ask real Flagsmith who gets the guilty combination right now (fixed probe identities, the app's traits),
 * then open the app as one affected identity with no flag mocking to prove the bug is live.
 */
export async function checkLive(s: Session, finding: Finding, when: 'before' | 'after', runLive = true) {
  const exposure: Exposure[] = [];
  for (const v of finding.viewports) exposure.push(await sampleExposure(s.scanner.discovery, finding.guilty, v));
  if (when === 'before') s.exposure.set(finding.id, exposure);
  s.push({ type: 'exposure', findingId: finding.id, exposure, when });
  const runIds: string[] = [];
  if (runLive) {
    const target = exposure.find((e) => e.exposed > 0);
    const probe = target?.probes.find((p) => p.exposed);
    if (target && probe) {
      const r = await s.scanner.rerun({}, target.viewport, `Live: ${probe.identity} on real Flagsmith`, 'live', { identity: probe.identity });
      runIds.push(r.id);
    }
  }
  return { exposure, runIds };
}

export async function createProposal(s: Session, findingId: string, req: FixRequest, explanation: string, rationale: string, proposedBy: Proposal['proposedBy']): Promise<Proposal> {
  const finding = s.finding(findingId);
  const ctx = await buildContext(s);
  const { def, before, after } = await buildChange(ctx, req);
  if (!s.exposure.get(finding.id)) {
    // The person should see who is affected before approving, even if the agent did not ask.
    const t0 = Date.now();
    const { exposure } = await checkLive(s, finding, 'before', true);
    s.activity({ findingId, kind: 'tool', source: 'flagsmith-api', tool: 'check_live_exposure', summary: exposure.map((e) => `${e.exposed} of ${e.sampled} sample ${e.viewport} users get this combination right now`).join('; '), ms: Date.now() - t0 });
  }
  const existing = [...s.proposals.values()].find((p) => p.findingId === findingId && p.status === 'proposed');
  if (existing) existing.status = 'dismissed';
  const p: Proposal = {
    id: `P${s.proposals.size + 1}-${findingId}`,
    scanId: s.id,
    findingId,
    createdAt: new Date().toISOString(),
    request: req,
    proposedBy,
    title: titleFor(req),
    explanation,
    rationale,
    flag: def.name,
    featureId: def.featureId!,
    environmentKey: ctx.discovery.environmentKey,
    environmentName: ctx.environmentName,
    projectId: ctx.projectId,
    before,
    after,
    changes: diffLines(def, before, after, ctx.segments),
    status: 'proposed',
    exposureBefore: s.exposure.get(finding.id) ?? [],
    liveRunIdsBefore: [],
    liveRunIdsAfter: [],
    dashboardUrl: `https://app.flagsmith.com/project/${ctx.projectId}/environment/${ctx.discovery.environmentKey}/features?feature=${def.featureId}`,
  };
  s.proposals.set(p.id, p);
  s.push({ type: 'proposal', proposal: p });
  return p;
}

const update = (s: Session, p: Proposal, status: Proposal['status'], detail?: string) => {
  p.status = status;
  p.statusDetail = detail;
  s.push({ type: 'proposal', proposal: p });
};

/** The only code path that writes to Flagsmith. Called by POST /approve with the id of a proposal the person saw. */
export async function approve(s: Session, proposalId: string) {
  const p = s.proposals.get(proposalId);
  if (!p) throw new Error('Unknown proposal');
  if (p.status !== 'proposed') throw new Error(`Proposal is ${p.status}, not awaiting approval`);
  const { admin } = await buildContext(s);
  update(s, p, 'applying', `Writing ${p.flag} in ${p.environmentName}`);
  try {
    const current = await admin.featureState(p.environmentKey, p.featureId);
    if (JSON.stringify(current) !== JSON.stringify(p.before)) {
      update(s, p, 'failed', `${p.flag} changed in Flagsmith after this was proposed. Nothing was written. Ask the agent again.`);
      return;
    }
    await admin.putFeatureState(p.environmentKey, p.featureId, p.after);
    p.appliedAt = new Date().toISOString();
    s.activity({ findingId: p.findingId, kind: 'note', source: 'flagsmith-api', summary: `Approved by a person. Wrote ${p.flag} (${p.changes.map((c) => `${c.scope}: ${c.from} → ${c.to}`).join('; ')})` });
  } catch (e: any) {
    update(s, p, 'failed', `Flagsmith rejected the change: ${e.message}`);
    return;
  }
  await recheck(s, p);
}

/** Re-check against live Flagsmith. The API can take a few seconds to reflect a write, so retry for ~20 s. */
export async function recheck(s: Session, p: Proposal) {
  const finding = s.finding(p.findingId);
  update(s, p, 'rechecking', 'Asking live Flagsmith who still gets this combination');
  const deadline = Date.now() + 20000;
  let exposure: Exposure[] = [];
  for (let attempt = 1; ; attempt++) {
    ({ exposure } = await checkLive(s, finding, 'after', false));
    const n = exposure.reduce((a, e) => a + e.exposed, 0);
    if (n === 0 || Date.now() > deadline) break;
    update(s, p, 'rechecking', `Waiting for Flagsmith to serve the change (try ${attempt}: ${n} sample users still affected)`);
    await sleep(2500);
  }
  p.exposureAfter = exposure;

  // Open the app as the people who were affected before, with real flags.
  const before = p.exposureBefore.length ? p.exposureBefore : s.exposure.get(finding.id) ?? [];
  const victims = before.flatMap((e) => e.probes.filter((x) => x.exposed).slice(0, 1).map((x) => ({ identity: x.identity, viewport: x.viewport as Viewport })));
  if (!victims.length) {
    const any = finding.viewports[0];
    victims.push({ identity: `flagmatrix-probe-${any}-1`, viewport: any });
  }
  update(s, p, 'rechecking', `Running the journey on live Flagsmith as ${victims.map((v) => v.identity).join(', ')}`);
  const runs = await Promise.all(victims.slice(0, 2).map((v) => s.scanner.rerun({}, v.viewport, `Live re-check: ${v.identity}`, 'live', { identity: v.identity })));
  p.liveRunIdsAfter = runs.map((r) => r.id);
  const stillExposed = exposure.reduce((a, e) => a + e.exposed, 0);
  const pass = runs.every((r) => r.status === 'pass');
  if (pass && stillExposed === 0) {
    p.verifiedAt = new Date().toISOString();
    update(s, p, 'verified', `0 of ${exposure.reduce((a, e) => a + e.sampled, 0)} sample users get the combination, and the journey completes on live Flagsmith.`);
  } else if (pass) {
    update(s, p, 'verified', `The journey completes on live Flagsmith. ${stillExposed} sample users still get the combination, but it no longer fails.`);
  } else {
    update(s, p, 'not_fixed', `Still failing on live Flagsmith: ${runs.find((r) => r.status !== 'pass')?.newSignals[0]?.message ?? 'journey failed'}`);
  }
}

export async function undo(s: Session, proposalId: string) {
  const p = s.proposals.get(proposalId);
  if (!p) throw new Error('Unknown proposal');
  if (!p.appliedAt || p.undoneAt) throw new Error('Nothing to undo');
  const { admin } = await buildContext(s);
  update(s, p, 'undoing', `Restoring the previous ${p.flag} state`);
  await admin.putFeatureState(p.environmentKey, p.featureId, p.before);
  p.undoneAt = new Date().toISOString();
  s.activity({ findingId: p.findingId, kind: 'note', source: 'flagsmith-api', summary: `Undo: restored ${p.flag} to its previous state` });
  update(s, p, 'undone', `${p.flag} is back to how it was before the fix.`);
}
