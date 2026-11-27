/**
 * Thin client for the Flagsmith Management (Admin) API.
 * Auth: `Authorization: Api-Key <organisation API key>`.
 *
 * Feature state reads/writes go through
 *   /api/__future__/environments/{env_key}/features/{feature_id}/
 * which returns and accepts the whole picture for one flag in one environment:
 * environment default (enabled, value, variant weights) plus segment overrides.
 * It works with v2 feature versioning, so we never touch versions by hand.
 */

export type FlagValueType = 'string' | 'integer' | 'boolean';
export interface FlagValue { type: FlagValueType; value: string }
export interface VariantWeight { id: number; weight: number }
export interface EnvDefault { enabled: boolean; value: FlagValue | null; variants: VariantWeight[] }
export interface SegmentOverride {
  segment: { id: number };
  priority: number;
  enabled: boolean;
  value: FlagValue | null;
  variants: VariantWeight[];
}
export interface FeatureStateDoc { environment_default: EnvDefault; segment_overrides: SegmentOverride[] }

export interface Feature { id: number; name: string; type: 'STANDARD' | 'MULTIVARIATE'; initial_value: string | null; description?: string | null }
export interface MvOption { id: number; key: string | null; string_value: string | null; integer_value: number | null; boolean_value: boolean | null; type: string; default_percentage_allocation: number }
export interface SegmentCondition { operator: string; property: string | null; value: string | null }
export interface SegmentRule { type: 'ALL' | 'ANY' | 'NONE'; rules: SegmentRule[]; conditions: SegmentCondition[] }
export interface Segment { id: number; name: string; rules: SegmentRule[] }
export interface Environment { id: number; name: string; api_key: string; project: number }

export class FlagsmithAdminError extends Error {
  constructor(public status: number, public path: string, public body: string) {
    super(`Flagsmith ${status} on ${path}: ${body.slice(0, 400)}`);
  }
}

export class FlagsmithAdmin {
  readonly v1: string;
  readonly root: string;

  constructor(private apiKey: string, apiUrl = 'https://api.flagsmith.com/api/v1/') {
    this.v1 = apiUrl.endsWith('/') ? apiUrl : apiUrl + '/';
    this.root = this.v1.replace(/v1\/$/, '');
  }

  /** Every call made is recorded here so the agent's activity log can show it. */
  onCall?: (method: string, path: string, status: number) => void;

  async request<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    const url = path.startsWith('http') ? path : path.startsWith('__future__') ? this.root + path : this.v1 + path;
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Api-Key ${this.apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    this.onCall?.(method, path, res.status);
    if (!res.ok) throw new FlagsmithAdminError(res.status, path, text);
    return (text ? JSON.parse(text) : undefined) as T;
  }

  private async all<T>(path: string): Promise<T[]> {
    const out: T[] = [];
    let next: string | null = path + (path.includes('?') ? '&' : '?') + 'page_size=100';
    while (next) {
      const page: any = await this.request('GET', next);
      if (Array.isArray(page)) return page as T[];
      out.push(...(page.results as T[]));
      next = page.next;
    }
    return out;
  }

  environment(envKey: string) { return this.request<Environment>('GET', `environments/${envKey}/`); }
  environments(projectId: number) { return this.all<Environment>(`environments/?project=${projectId}`); }
  features(projectId: number) { return this.all<Feature>(`projects/${projectId}/features/`); }
  createFeature(projectId: number, body: Record<string, unknown>) { return this.request<Feature>('POST', `projects/${projectId}/features/`, body); }
  mvOptions(projectId: number, featureId: number) { return this.all<MvOption>(`projects/${projectId}/features/${featureId}/mv-options/`); }
  createMvOption(projectId: number, featureId: number, body: Record<string, unknown>) {
    return this.request<MvOption>('POST', `projects/${projectId}/features/${featureId}/mv-options/`, { feature: featureId, ...body });
  }
  segments(projectId: number) { return this.all<Segment>(`projects/${projectId}/segments/`); }
  createSegment(projectId: number, body: Record<string, unknown>) { return this.request<Segment>('POST', `projects/${projectId}/segments/`, { project: projectId, ...body }); }

  featureState(envKey: string, featureId: number) {
    return this.request<FeatureStateDoc>('GET', `__future__/environments/${envKey}/features/${featureId}/`);
  }
  /** Replace the whole state for a flag (what Undo uses). */
  putFeatureState(envKey: string, featureId: number, doc: FeatureStateDoc) {
    return this.request<FeatureStateDoc>('PUT', `__future__/environments/${envKey}/features/${featureId}/`, doc);
  }
  patchFeatureState(envKey: string, featureId: number, doc: Partial<FeatureStateDoc>) {
    return this.request<FeatureStateDoc>('PATCH', `__future__/environments/${envKey}/features/${featureId}/`, doc);
  }
}

/** Value of a multivariate option as the SDK would serve it. */
export function mvOptionValue(o: MvOption): string | number | boolean | null {
  if (o.type === 'int') return o.integer_value;
  if (o.type === 'bool') return o.boolean_value;
  return o.string_value;
}
