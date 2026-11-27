/**
 * Creates (or resets) the demo shop's flags and segments in the Flagsmith environment named by
 * FLAGSMITH_ENVIRONMENT_KEY, using the Management API. Safe to run more than once.
 *
 * The state it sets up is a realistic "two teams, two rollouts" situation:
 *   - promo_banner      multivariate: control "short", variant "tall" served to 50% of users
 *   - sticky_checkout_bar  off by default, ON for the `mobile_users` segment (trait device = mobile)
 *   - new_checkout_form    off by default, ON for the `new_checkout_beta` segment (50% of users)
 *   - express_pay       multivariate JSON config: control "standard", variant "one_tap" for 30% of users
 *   - dark_mode         off
 *   - free_shipping_bar on
 * Each flag works on its own. Two pairs do not (see demo-shop/README).
 */
import { loadEnv } from '../engine/src/env.js';
import { FlagsmithAdmin, type FeatureStateDoc, type Segment } from '../engine/src/flagsmith-admin.js';

loadEnv();
const envKey = process.env.FLAGSMITH_ENVIRONMENT_KEY!;
const fs = new FlagsmithAdmin(process.env.FLAGSMITH_API_KEY!, process.env.FLAGSMITH_API_URL || undefined);
if (!envKey || !process.env.FLAGSMITH_API_KEY) throw new Error('Set FLAGSMITH_ENVIRONMENT_KEY and FLAGSMITH_API_KEY in .env');

const STANDARD_PAY = JSON.stringify({ mode: 'standard', label: 'Express checkout', providers: ['card', 'paypal', 'applepay'], confirm_step: true });
const ONE_TAP_PAY = JSON.stringify({ mode: 'one_tap', label: 'Pay in one tap', confirm_step: false });

interface FlagSpec {
  name: string;
  description: string;
  type: 'STANDARD' | 'MULTIVARIATE';
  enabled: boolean;
  value: string | null;
  variants?: { key: string; value: string; weight: number }[];
  segmentOn?: string;
}

const FLAGS: FlagSpec[] = [
  { name: 'promo_banner', description: 'Seasonal promo banner. Variant "tall" is being A/B tested.', type: 'MULTIVARIATE', enabled: true, value: 'short', variants: [{ key: 'tall', value: 'tall', weight: 50 }] },
  { name: 'sticky_checkout_bar', description: 'Sticky bar with the Pay button pinned to the bottom of the screen. Launched for mobile.', type: 'STANDARD', enabled: false, value: null, segmentOn: 'mobile_users' },
  { name: 'new_checkout_form', description: 'Redesigned one-page checkout form. In beta for half of users.', type: 'STANDARD', enabled: false, value: null, segmentOn: 'new_checkout_beta' },
  { name: 'express_pay', description: 'Express payment config (JSON). Variant "one_tap" is being tested.', type: 'MULTIVARIATE', enabled: true, value: STANDARD_PAY, variants: [{ key: 'one_tap', value: ONE_TAP_PAY, weight: 30 }] },
  { name: 'dark_mode', description: 'Dark theme for the shop.', type: 'STANDARD', enabled: false, value: null },
  { name: 'free_shipping_bar', description: 'Free shipping progress bar in the cart.', type: 'STANDARD', enabled: true, value: 'Free shipping on orders over $50' },
];

const SEGMENTS = [
  { name: 'mobile_users', rules: [{ type: 'ALL', rules: [{ type: 'ANY', rules: [], conditions: [{ operator: 'EQUAL', property: 'device', value: 'mobile' }] }], conditions: [] }] },
  { name: 'new_checkout_beta', rules: [{ type: 'ALL', rules: [{ type: 'ANY', rules: [], conditions: [{ operator: 'PERCENTAGE_SPLIT', property: null, value: '50' }] }], conditions: [] }] },
];

const env = await fs.environment(envKey);
const projectId = env.project;
console.log(`Environment "${env.name}" in project ${projectId}`);

const existingSegments = await fs.segments(projectId);
const segmentByName = new Map<string, Segment>(existingSegments.map((s) => [s.name, s]));
for (const s of SEGMENTS) {
  if (!segmentByName.has(s.name)) {
    const created = await fs.createSegment(projectId, s);
    segmentByName.set(s.name, created);
    console.log(`  created segment ${s.name} (#${created.id})`);
  } else console.log(`  segment ${s.name} exists (#${segmentByName.get(s.name)!.id})`);
}

const existing = new Map((await fs.features(projectId)).map((f) => [f.name, f]));
for (const spec of FLAGS) {
  let feature = existing.get(spec.name);
  if (!feature) {
    feature = await fs.createFeature(projectId, {
      name: spec.name, description: spec.description, type: spec.type, default_enabled: spec.enabled, initial_value: spec.value,
    });
    console.log(`  created ${spec.name} (#${feature.id})`);
  } else console.log(`  ${spec.name} exists (#${feature.id})`);

  const options = await fs.mvOptions(projectId, feature.id);
  const variantWeights = [];
  for (const v of spec.variants ?? []) {
    let opt = options.find((o) => o.key === v.key || o.string_value === v.value);
    if (!opt) {
      opt = await fs.createMvOption(projectId, feature.id, { key: v.key, type: 'unicode', string_value: v.value, default_percentage_allocation: 0 });
      console.log(`    added variant ${v.key} (#${opt.id})`);
    }
    variantWeights.push({ id: opt.id, weight: v.weight });
  }

  const doc: FeatureStateDoc = {
    environment_default: {
      enabled: spec.enabled,
      value: spec.value === null ? null : { type: 'string', value: spec.value },
      // boolean flags reject a `variants` key, even an empty one
      ...(spec.type === 'MULTIVARIATE' ? { variants: variantWeights } : {}),
    } as FeatureStateDoc['environment_default'],
    segment_overrides: spec.segmentOn
      ? [{ segment: { id: segmentByName.get(spec.segmentOn)!.id }, priority: 0, enabled: true, value: null } as FeatureStateDoc['segment_overrides'][number]]
      : [],
  };
  await fs.putFeatureState(envKey, feature.id, doc);
  const back = await fs.featureState(envKey, feature.id);
  console.log(`    state: enabled=${back.environment_default.enabled} value=${JSON.stringify(back.environment_default.value?.value)?.slice(0, 40)} variants=${JSON.stringify(back.environment_default.variants)} overrides=${back.segment_overrides.length}`);
}
// Experiment metric. Planted mismatch: the shop sends `purchase_click`, this metric listens for `checkout_completed`.
try {
  const metrics: any = await fs.request('GET', `environments/${envKey}/experiment-metrics/?page_size=100`);
  const list: any[] = Array.isArray(metrics) ? metrics : metrics.results ?? [];
  if (!list.some((m) => m.name === 'Checkout conversion')) {
    await fs.request('POST', `environments/${envKey}/experiment-metrics/`, {
      name: 'Checkout conversion', aggregation: 'occurrence', direction: 'up', definition: { version: 1, event: 'checkout_completed' },
    });
    console.log('  created metric "Checkout conversion" (event checkout_completed)');
  } else console.log('  metric "Checkout conversion" exists');
} catch (e: any) {
  console.log(`  could not create the experiment metric (Experimentation may not be enabled): ${e.message.slice(0, 160)}`);
}
console.log('Seed done.');
