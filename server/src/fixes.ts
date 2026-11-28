import type { Discovery, Exposure, FeatureStateDoc, FlagDef, FlagsmithAdmin, Segment, SegmentRule } from '@flagmatrix/engine';

/** The only kinds of change the agent may propose. */
export type FixRequest =
  | { kind: 'turn_off'; flag: string }
  | { kind: 'set_variant'; flag: string; variant: string }
  | { kind: 'segment_override'; flag: string; segment: string; variant?: string; enabled?: boolean };

export type ProposalStatus = 'proposed' | 'dismissed' | 'applying' | 'rechecking' | 'verified' | 'not_fixed' | 'failed' | 'undoing' | 'undone';

export interface ChangeLine { scope: string; from: string; to: string }

export interface Proposal {
  id: string;
  scanId: string;
  findingId: string;
  createdAt: string;
  request: FixRequest;
  /** Who made the proposal: the model, or the built-in rules when the model was unavailable. */
  proposedBy: { kind: 'model'; model: string } | { kind: 'rules'; reason: string };
  title: string;
  explanation: string;
  rationale: string;
  flag: string;
  featureId: number;
  environmentKey: string;
  environmentName: string;
  projectId: number;
  /** Exact Flagsmith state before and the exact state Approve will write. The person approves this, nothing else. */
  before: FeatureStateDoc;
  after: FeatureStateDoc;
  changes: ChangeLine[];
  status: ProposalStatus;
  statusDetail?: string;
  exposureBefore: Exposure[];
  exposureAfter?: Exposure[];
  liveRunIdsBefore: string[];
  liveRunIdsAfter: string[];
  appliedAt?: string;
  verifiedAt?: string;
  undoneAt?: string;
  dashboardUrl: string;
}

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

/** Variant weights that serve one option to 100% (control → all variants at 0). */
function weightsFor(def: FlagDef, doc: FeatureStateDoc, variant: string) {
  const opt = def.options.find((o) => o.id === variant);
  if (!opt) throw new Error(`${def.name} has no value "${variant}". Values: ${def.options.map((o) => o.id).join(', ')}`);
  const ids = new Set([...doc.environment_default.variants.map((v) => v.id), ...def.options.filter((o) => o.mvOptionId).map((o) => o.mvOptionId!)]);
  return [...ids].map((id) => ({ id, weight: opt.mvOptionId === id ? 100 : 0 }));
}

function conditionProps(rules: SegmentRule[]): string[] {
  const out: string[] = [];
  for (const r of rules) {
    for (const c of r.conditions ?? []) if (c.property && c.operator !== 'PERCENTAGE_SPLIT') out.push(c.property);
    out.push(...conditionProps(r.rules ?? []));
  }
  return out;
}

export interface BuildContext {
  admin: FlagsmithAdmin;
  discovery: Discovery;
  flags: FlagDef[];
  projectId: number;
  segments: Segment[];
}

/** Turn a fix request into the exact before/after Flagsmith state. Throws with a reason the agent can read. */
export async function buildChange(ctx: BuildContext, req: FixRequest): Promise<{ def: FlagDef; before: FeatureStateDoc; after: FeatureStateDoc }> {
  const def = ctx.flags.find((f) => f.name === req.flag);
  if (!def || !def.featureId) throw new Error(`Unknown flag "${req.flag}".`);
  const before = await ctx.admin.featureState(ctx.discovery.environmentKey, def.featureId);
  const after = clone(before);

  if (req.kind === 'turn_off') {
    after.environment_default.enabled = false;
    for (const o of after.segment_overrides) o.enabled = false;
  } else if (req.kind === 'set_variant') {
    if (req.variant === 'off') return buildChange(ctx, { kind: 'turn_off', flag: req.flag });
    if (def.kind !== 'multivariate') throw new Error(`${def.name} is not multivariate; use turn_off.`);
    after.environment_default.enabled = true;
    after.environment_default.variants = weightsFor(def, before, req.variant);
  } else if (req.kind === 'segment_override') {
    const seg = ctx.segments.find((s) => s.name === req.segment || String(s.id) === String(req.segment));
    if (!seg) throw new Error(`No segment "${req.segment}". Segments: ${ctx.segments.map((s) => s.name).join(', ') || 'none'}.`);
    // Segments match identity traits, not screen size, and do not reach anonymous users.
    if (!ctx.discovery.identifies) throw new Error('The app does not identify users, so a segment override would never apply. Propose turn_off or set_variant instead.');
    const sent = new Set(Object.values(ctx.discovery.traits).flatMap((t) => Object.keys(t ?? {})));
    const needed = conditionProps(seg.rules);
    const missing = needed.filter((p) => !sent.has(p));
    if (missing.length) throw new Error(`Segment "${seg.name}" matches trait(s) ${missing.join(', ')} that the app never sends (it sends: ${[...sent].join(', ') || 'none'}). Not allowed.`);
    let o = after.segment_overrides.find((x) => x.segment.id === seg.id);
    if (!o) {
      o = { segment: { id: seg.id }, priority: after.segment_overrides.length, enabled: true, value: after.environment_default.value, variants: [] };
      after.segment_overrides.unshift(o);
      after.segment_overrides.forEach((x, i) => (x.priority = i));
    }
    if (req.variant === 'off' || req.enabled === false) o.enabled = false;
    else {
      o.enabled = true;
      if (req.variant) {
        if (def.kind !== 'multivariate') throw new Error(`${def.name} is not multivariate; give enabled true/false instead of a variant.`);
        o.value = after.environment_default.value;
        o.variants = weightsFor(def, before, req.variant);
      }
    }
    if (def.kind !== 'multivariate') for (const x of after.segment_overrides) delete (x as any).variants;
  }
  if (def.kind !== 'multivariate') delete (after.environment_default as any).variants;
  if (JSON.stringify(before) === JSON.stringify(after)) throw new Error('That change would not change anything in Flagsmith.');
  return { def, before, after };
}

/** Human-readable lines for one flag state: "Default", and one per segment override. */
export function describeState(def: FlagDef, doc: FeatureStateDoc, segments: Segment[]): Record<string, string> {
  const segName = (id: number) => segments.find((s) => s.id === id)?.name ?? `segment ${id}`;
  const serve = (enabled: boolean, variants: { id: number; weight: number }[] | undefined) => {
    if (!enabled) return 'off';
    if (def.kind !== 'multivariate') return 'on';
    const control = def.options.find((o) => o.enabled && !o.mvOptionId)?.id ?? 'control';
    const parts = (variants ?? []).filter((v) => v.weight > 0).map((v) => `${def.options.find((o) => o.mvOptionId === v.id)?.id ?? v.id} ${v.weight}%`);
    const rest = 100 - (variants ?? []).reduce((n, v) => n + v.weight, 0);
    return rest >= 100 ? control : [rest > 0 ? `${control} ${rest}%` : null, ...parts].filter(Boolean).join(' · ');
  };
  const out: Record<string, string> = { 'Everyone (default)': serve(doc.environment_default.enabled, doc.environment_default.variants) };
  for (const o of doc.segment_overrides) out[`Segment ${segName(o.segment.id)}`] = serve(o.enabled, o.variants?.length ? o.variants : doc.environment_default.variants);
  return out;
}

export function diffLines(def: FlagDef, before: FeatureStateDoc, after: FeatureStateDoc, segments: Segment[]): ChangeLine[] {
  const a = describeState(def, before, segments);
  const b = describeState(def, after, segments);
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  return keys.filter((k) => a[k] !== b[k]).map((k) => ({ scope: k, from: a[k] ?? 'no override', to: b[k] ?? 'no override' }));
}

export function titleFor(req: FixRequest): string {
  if (req.kind === 'turn_off') return `Turn off ${req.flag}`;
  if (req.kind === 'set_variant') return `Serve ${req.flag}=${req.variant} to everyone`;
  return `Override ${req.flag} for segment ${req.segment}${req.variant ? `: serve ${req.variant}` : req.enabled === false ? ': off' : ''}`;
}
