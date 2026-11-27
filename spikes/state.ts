// Print how Flagsmith serves each demo flag right now (Management API read).
import { loadEnv, FlagsmithAdmin } from '../engine/src/index.js';
loadEnv();
const a = new FlagsmithAdmin(process.env.FLAGSMITH_API_KEY!);
const env = await a.environment(process.env.FLAGSMITH_ENVIRONMENT_KEY!);
for (const f of await a.features(env.project)) {
  const s = await a.featureState(env.api_key, f.id);
  console.log(f.name.padEnd(20), 'enabled=' + s.environment_default.enabled, 'variants=' + JSON.stringify(s.environment_default.variants ?? []), 'overrides=' + JSON.stringify(s.segment_overrides.map((o) => ({ seg: o.segment.id, on: o.enabled, v: o.variants }))));
}
