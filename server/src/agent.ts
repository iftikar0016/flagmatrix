import OpenAI from 'openai';
import { describeCombo, type Finding, type RunResult, type Viewport } from '@flagmatrix/engine';
import { buildContext, checkLive, createProposal } from './apply.js';
import { describeState, type FixRequest } from './fixes.js';
import { FlagsmithMcp } from './mcp.js';
import type { ActivityEntry, Session } from './session.js';

/**
 * The investigating agent. It runs once per finding, after the scan, with READ-ONLY tools:
 * scan evidence, re-running a combination in the browser, live exposure checks, and Flagsmith reads
 * through the Flagsmith MCP server (read-only allowlist). Its last act is propose_fix, which only
 * records a proposal. There is no write tool: Flagsmith changes only in apply.ts, after a person approves.
 */

const SYSTEM = `You are FlagMatrix's investigator. FlagMatrix opened a web app in a headless browser under many combinations of Flagsmith feature-flag values and found a bug that only appears when two flag values are on together. Every flag value works on its own.

Your job: understand the failure, check how the flags are configured in Flagsmith right now and who is affected, then propose ONE change in Flagsmith that stops the broken combination with the smallest blast radius.

Rules:
- You cannot change Flagsmith. You have no write tool. Your last step is propose_fix; a person reviews it and decides.
- Allowed fixes: turn_off one flag in this environment; set_variant to serve one value of a multivariate flag to everyone; or segment_override for an existing segment.
- Only propose segment_override if the app identifies users AND sends a trait the segment matches (check get_app_traits). Segments match identity traits, not screen size, and never reach anonymous users.
- Prefer the targeted fix: if the bug is limited to one kind of user (e.g. mobile) and a matching segment exists, override only for that segment. If one of the two values is an experiment arm or newer rollout, change that one rather than a long-standing feature.
- Call check_live_exposure once to learn who is affected right now.
- Before proposing, use rerun_combination to check that the values your fix would produce actually pass for the affected viewport.
- Be concise. Work in at most 8 tool calls. Then call propose_fix with a plain-language explanation a product manager understands (what breaks, for whom, why) and a one-sentence rationale for the chosen fix.`;

type Tool = OpenAI.Chat.Completions.ChatCompletionTool;

const fn = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []): Tool => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, required } },
});

function runEvidence(r: RunResult | undefined, s: Session) {
  if (!r) return { error: 'No such run' };
  const base = Object.fromEntries(s.scanner.flags.map((f) => [f.name, f.baseline]));
  const changed = Object.fromEntries(Object.entries(r.combo).filter(([k, v]) => base[k] !== v));
  return {
    run_id: r.id, phase: r.phase, viewport: r.viewport, status: r.status, label: r.label,
    flags_changed_from_baseline: changed, live_identity: r.live?.identity, served_flags: r.servedFlags,
    failed_step: r.failedStepLabel, new_problems: r.newSignals.map((x) => x.message),
    blocker: r.blocker ? { target: r.blocker.target, covered_by: r.blocker.blocker, target_box: r.blocker.targetBox, blocker_box: r.blocker.blockerBox } : null,
  };
}

export async function investigate(s: Session, findingId: string) {
  if (s.agentBusy.has(findingId)) return;
  s.agentBusy.add(findingId);
  const finding = s.finding(findingId);
  const log = (e: Omit<ActivityEntry, 'at' | 'findingId'>) => s.activity({ findingId, ...e });
  s.push({ type: 'agent-state', findingId, state: 'running' });
  try {
    const key = process.env.LLM_API_KEY;
    if (key) {
      try {
        await llmInvestigate(s, finding, log);
        return;
      } catch (e: any) {
        log({ kind: 'error', source: 'model', summary: `Model run failed (${e.message.slice(0, 160)}). Falling back to built-in rules.` });
      }
    } else log({ kind: 'note', source: 'rules', summary: 'No LLM_API_KEY set: investigating with built-in rules.' });
    await rulesInvestigate(s, finding, log);
  } catch (e: any) {
    log({ kind: 'error', summary: e.message });
    s.push({ type: 'agent-state', findingId, state: 'failed', message: e.message });
  } finally {
    s.agentBusy.delete(findingId);
  }
}

/** Shared tool implementations (used by the model and by the rules fallback). */
function makeTools(s: Session, finding: Finding, mcp: FlagsmithMcp | null) {
  const impl: Record<string, (a: any) => Promise<unknown>> = {
    get_run: async (a) => runEvidence(s.run(a.run_id), s),
    rerun_combination: async (a) => {
      const vp: Viewport = a.viewport === 'desktop' ? 'desktop' : 'mobile';
      const r = await s.scanner.rerun(a.flags ?? {}, vp, `Agent: ${describeCombo(a.flags ?? {})}`, 'confirm');
      return runEvidence(r, s);
    },
    get_feature_state: async (a) => {
      const ctx = await buildContext(s);
      const def = ctx.flags.find((f) => f.name === a.flag);
      if (!def?.featureId) return { error: `Unknown flag ${a.flag}` };
      const doc = await ctx.admin.featureState(ctx.discovery.environmentKey, def.featureId);
      return { flag: def.name, environment: ctx.environmentName, serving: describeState(def, doc, ctx.segments), values: def.options.map((o) => o.id), description: def.description };
    },
    get_app_traits: async () => ({ identifies_users: s.scanner.discovery.identifies, traits_sent_per_viewport: s.scanner.discovery.traits }),
    check_live_exposure: async () => {
      const { exposure, runIds } = await checkLive(s, finding, 'before', true);
      const live = runIds.map((id) => s.run(id)).filter(Boolean) as RunResult[];
      return {
        right_now: exposure.map((e) => `${e.exposed} of ${e.sampled} sample ${e.viewport} users get ${describeCombo(finding.guilty)}`),
        live_browser_check: live.map((r) => `${r.live?.identity} on ${r.viewport}: ${r.status === 'fail' ? `FAILS — ${r.newSignals[0]?.message}` : 'passes'}`),
      };
    },
  };
  const tools: Tool[] = [
    fn('get_run', 'Evidence for one browser run: flags changed, failed step, errors, which element covered the click target.', { run_id: { type: 'string' } }, ['run_id']),
    fn('rerun_combination', 'Run the user journey again in a real browser with these flag values (others stay at baseline). Use it to test a hypothesis or a fix before proposing it.', {
      flags: { type: 'object', description: 'flag name -> value id, e.g. {"promo_banner":"short","sticky_checkout_bar":"on"}', additionalProperties: { type: 'string' } },
      viewport: { type: 'string', enum: ['desktop', 'mobile'] },
    }, ['flags', 'viewport']),
    fn('get_feature_state', 'Read how Flagsmith serves a flag in this environment right now: default, variant split, segment overrides (Flagsmith Management API, read only).', { flag: { type: 'string' } }, ['flag']),
    fn('get_app_traits', 'Which identity traits the app sends to Flagsmith, per viewport, and whether it identifies users.', {}),
    fn('check_live_exposure', 'Ask live Flagsmith which of 20 sample users per viewport get the broken combination right now, and open the app as one of them with real flags.', {}),
  ];
  for (const t of mcp?.tools ?? []) {
    const name = `flagsmith_${t.name}`;
    tools.push({ type: 'function', function: { name, description: `[Flagsmith MCP, read-only] ${t.description}`, parameters: sanitizeSchema(t.inputSchema) } });
    impl[name] = (a) => mcp!.call(t.name, a);
  }
  tools.push(
    fn('propose_fix', 'Finish: propose ONE change for a person to approve. This does not change anything in Flagsmith.', {
      kind: { type: 'string', enum: ['turn_off', 'set_variant', 'segment_override'] },
      flag: { type: 'string' },
      variant: { type: 'string', description: 'set_variant / segment_override on a multivariate flag: the value to serve' },
      segment: { type: 'string', description: 'segment_override: segment name' },
      enabled: { type: 'boolean', description: 'segment_override on a boolean flag: on or off for that segment' },
      explanation: { type: 'string', description: 'Plain-language cause: what breaks, for whom, why.' },
      rationale: { type: 'string', description: 'One sentence: why this fix and not another.' },
    }, ['kind', 'flag', 'explanation', 'rationale']),
  );
  return { tools, impl };
}

/** Groq and some OpenAI-compatible providers reject a few JSON-schema keywords; keep it plain. */
function sanitizeSchema(schema: any): any {
  if (!schema || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) return schema.map(sanitizeSchema);
  const out: any = {};
  for (const [k, v] of Object.entries(schema)) {
    if (['$schema', 'format', 'minLength', 'maxLength', 'minimum', 'maximum', 'default', 'additionalProperties'].includes(k)) continue;
    if (k === 'type' && Array.isArray(v)) { out.type = (v as string[]).find((t) => t !== 'null') ?? 'string'; continue; }
    out[k] = sanitizeSchema(v);
  }
  if (out.type === 'object' && !out.properties) out.properties = {};
  return out;
}

const sourceOf = (tool: string): ActivityEntry['source'] =>
  tool.startsWith('flagsmith_') ? 'flagsmith-mcp' : tool === 'get_feature_state' ? 'flagsmith-api' : tool === 'check_live_exposure' ? 'flagsmith-api' : 'flagmatrix';

function shortResult(x: unknown): string {
  const s = typeof x === 'string' ? x : JSON.stringify(x);
  return s.length > 220 ? s.slice(0, 220) + '…' : s;
}

async function llmInvestigate(s: Session, finding: Finding, log: (e: Omit<ActivityEntry, 'at' | 'findingId'>) => void) {
  const client = new OpenAI({ apiKey: process.env.LLM_API_KEY, baseURL: process.env.LLM_BASE_URL || 'https://api.groq.com/openai/v1' });
  const models = [process.env.LLM_MODEL || 'openai/gpt-oss-120b', process.env.LLM_FALLBACK_MODEL || 'openai/gpt-oss-120b'].filter((m, i, a) => a.indexOf(m) === i);
  let mcp: FlagsmithMcp | null = null;
  if (process.env.FLAGSMITH_API_KEY) {
    try {
      mcp = new FlagsmithMcp(process.env.FLAGSMITH_API_KEY);
      await mcp.connect();
      log({ kind: 'note', source: 'flagsmith-mcp', summary: `Connected to the Flagsmith MCP server: ${mcp.tools.length} read-only tools available to the agent` });
    } catch (e: any) {
      log({ kind: 'note', source: 'flagsmith-mcp', summary: `Flagsmith MCP unavailable (${e.message.slice(0, 100)}); using the Management API for reads` });
      mcp = null;
    }
  }
  const ctx = await buildContext(s);
  const { tools, impl } = makeTools(s, finding, mcp);
  const runsForFinding = [finding.failRunId, finding.baselineRunId, ...finding.isolationRunIds];
  const context = {
    finding: { id: finding.id, guilty_values: finding.guilty, viewports: finding.viewports, summary: finding.summary, each_value_alone_passes: finding.aloneOk },
    runs: runsForFinding.map((id) => ({ id, label: s.run(id)?.label, status: s.run(id)?.status, viewport: s.run(id)?.viewport })),
    flags: s.scanner.flags.map((f) => ({ name: f.name, feature_id: f.featureId, kind: f.kind, values: f.options.map((o) => o.id), baseline: f.baseline, description: f.description })),
    flagsmith: { project_id: ctx.projectId, environment_api_key: ctx.discovery.environmentKey, environment: ctx.environmentName },
  };
  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: `Investigate this finding and propose a fix.\n\n${JSON.stringify(context, null, 1)}` },
  ];

  let model = models[0];
  log({ kind: 'model', source: 'model', summary: `Investigating with ${model}` });
  s.push({ type: 'agent-state', findingId: finding.id, state: 'running', model });
  for (let turn = 0; turn < 14; turn++) {
    let res: OpenAI.Chat.Completions.ChatCompletion;
    try {
      res = await client.chat.completions.create({
        model, messages, tools, tool_choice: 'auto', temperature: 0.2, max_tokens: 2048,
        ...(/gpt-oss|qwen3/.test(model) ? { reasoning_effort: 'low' as const } : {}),
      });
    } catch (e: any) {
      // Groq validates tool arguments server-side and rejects the whole turn; tell the model and let it retry.
      if (/tool call validation|tool_use_failed|failed to call a function/i.test(String(e.message))) {
        log({ kind: 'note', source: 'model', summary: `Model sent invalid tool arguments; asking it to retry (${String(e.message).slice(0, 140)})` });
        messages.push({ role: 'user', content: `Your last tool call was rejected: ${String(e.message).slice(0, 400)}. Retry with arguments that match the tool schema exactly (ids such as project_pk and feature ids are integers, not strings).` });
        continue;
      }
      const next = models[models.indexOf(model) + 1];
      if (next && turn === 0) {
        log({ kind: 'note', source: 'model', summary: `${model} unavailable (${String(e.message).slice(0, 120)}). Switching to ${next}.` });
        model = next;
        s.push({ type: 'agent-state', findingId: finding.id, state: 'running', model });
        turn--;
        continue;
      }
      throw e;
    }
    const msg = res.choices[0].message;
    messages.push(msg);
    if (msg.content?.trim()) log({ kind: 'model', source: 'model', summary: msg.content.trim().slice(0, 400) });
    const calls = msg.tool_calls ?? [];
    if (!calls.length) {
      messages.push({ role: 'user', content: 'Call propose_fix now with your best fix.' });
      continue;
    }
    for (const c of calls) {
      let args: any = {};
      try { args = JSON.parse(c.function.arguments || '{}'); } catch { /* empty */ }
      const name = c.function.name;
      if (name === 'propose_fix') {
        try {
          const req = toRequest(args);
          const p = await createProposal(s, finding.id, req, String(args.explanation ?? ''), String(args.rationale ?? ''));
          log({ kind: 'proposal', source: 'model', tool: name, args, summary: `Proposed: ${p.title}. Waiting for a person to approve.` });
          s.push({ type: 'agent-state', findingId: finding.id, state: 'proposed', model });
          return;
        } catch (e: any) {
          log({ kind: 'error', source: 'flagmatrix', tool: name, args, summary: `Rejected by FlagMatrix: ${e.message}` });
          messages.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify({ error: e.message }) });
          continue;
        }
      }
      const t0 = Date.now();
      let result: unknown;
      try {
        if (!impl[name]) throw new Error(`Unknown tool ${name}`);
        result = await impl[name](args);
      } catch (e: any) {
        result = { error: e.message };
      }
      log({ kind: 'tool', source: sourceOf(name), tool: name, args, summary: shortResult(result), ms: Date.now() - t0 });
      messages.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(result).slice(0, 6000) });
    }
  }
  throw new Error('The model did not propose a fix within its turn limit');
}

function toRequest(a: any): FixRequest {
  if (a.kind === 'turn_off') return { kind: 'turn_off', flag: a.flag };
  if (a.kind === 'set_variant') {
    if (!a.variant) throw new Error('set_variant needs a variant');
    return { kind: 'set_variant', flag: a.flag, variant: a.variant };
  }
  if (a.kind === 'segment_override') {
    if (!a.segment) throw new Error('segment_override needs a segment');
    return { kind: 'segment_override', flag: a.flag, segment: a.segment, variant: a.variant, enabled: a.enabled };
  }
  throw new Error(`Unknown fix kind ${a.kind}`);
}

/** Deterministic fallback with the same tools and the same stop-and-ask boundary. */
async function rulesInvestigate(s: Session, finding: Finding, log: (e: Omit<ActivityEntry, 'at' | 'findingId'>) => void) {
  const { impl } = makeTools(s, finding, null);
  const call = async (name: string, args: any = {}) => {
    const t0 = Date.now();
    const r = await impl[name](args);
    log({ kind: 'tool', source: sourceOf(name) === 'flagmatrix' ? 'rules' : sourceOf(name), tool: name, args, summary: shortResult(r), ms: Date.now() - t0 });
    return r as any;
  };
  await call('get_run', { run_id: finding.failRunId });
  for (const flag of Object.keys(finding.guilty)) await call('get_feature_state', { flag });
  const traits = await call('get_app_traits');
  await call('check_live_exposure');

  const ctx = await buildContext(s);
  const entries = Object.entries(finding.guilty);
  const isVariant = ([k, v]: [string, string]) => !!ctx.flags.find((f) => f.name === k)?.options.find((o) => o.id === v)?.mvOptionId;
  const [flag, value] = entries.find(isVariant) ?? entries.find(([k]) => ctx.flags.find((f) => f.name === k)?.baseline === 'off') ?? entries[0];
  const def = ctx.flags.find((f) => f.name === flag)!;
  const control = def.options.find((o) => o.enabled && !o.mvOptionId)?.id;

  let req: FixRequest;
  const onlyMobile = finding.viewports.length === 1 && finding.viewports[0] === 'mobile';
  const deviceTrait = Object.entries(traits.traits_sent_per_viewport?.mobile ?? {}).find(([, v]) => v === 'mobile')?.[0];
  const seg = deviceTrait ? ctx.segments.find((sg) => JSON.stringify(sg.rules).includes(`"property":"${deviceTrait}"`) && JSON.stringify(sg.rules).includes('"value":"mobile"')) : undefined;
  if (onlyMobile && traits.identifies_users && seg && def.kind === 'multivariate' && control) req = { kind: 'segment_override', flag, segment: seg.name, variant: control };
  else if (def.kind === 'multivariate' && control) req = { kind: 'set_variant', flag, variant: control };
  else req = { kind: 'turn_off', flag };

  const test = { ...finding.guilty, [flag]: req.kind === 'turn_off' ? 'off' : control! };
  await call('rerun_combination', { flags: test, viewport: finding.viewports[0] });
  const other = entries.find(([k]) => k !== flag);
  const explanation = `${finding.summary} Each value works on its own; together they break the journey.`;
  const rationale = req.kind === 'segment_override'
    ? `Only ${seg!.name} are affected, so serve ${control} to that segment and leave ${value} running for everyone else${other ? ` and ${other[0]} untouched` : ''}.`
    : `${flag}=${value} is the experimental value, so take it out of rotation rather than turning off ${other?.[0] ?? 'the other flag'}.`;
  const p = await createProposal(s, finding.id, req, explanation, rationale);
  log({ kind: 'proposal', source: 'rules', tool: 'propose_fix', args: req, summary: `Proposed: ${p.title}. Waiting for a person to approve.` });
  s.push({ type: 'agent-state', findingId: finding.id, state: 'proposed', model: 'built-in rules' });
}
