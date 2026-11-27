/** A value a flag can take in a scan: off, on (boolean flags), or one multivariate value. */
export interface FlagOption {
  id: string; // "off", "on", or a variant label such as "tall"
  enabled: boolean;
  value: string | number | boolean | null;
  /** Flagsmith multivariate option id, when this option is a variant (not control). */
  mvOptionId?: number;
}

export interface FlagDef {
  name: string;
  featureId?: number;
  kind: 'boolean' | 'multivariate' | 'config';
  options: FlagOption[];
  /** Option id an anonymous visitor gets right now (the environment default). */
  baseline: string;
  description?: string | null;
}

/** flag name -> option id */
export type Combination = Record<string, string>;

export type Viewport = 'desktop' | 'mobile';
export const VIEWPORTS: Record<Viewport, { width: number; height: number; isMobile: boolean; hasTouch: boolean }> = {
  desktop: { width: 1440, height: 900, isMobile: false, hasTouch: false },
  mobile: { width: 390, height: 844, isMobile: true, hasTouch: true },
};

export type Target = string | { text?: string; role?: string; name?: string; selector?: string; label?: string };
export type JourneyStep =
  | { goto: string }
  | { click: Target }
  | { fill: Target; value: string }
  | { expect: string };

export interface Journey { name: string; steps: JourneyStep[] }

export interface Box { x: number; y: number; width: number; height: number }

export interface StepShot { step: number; label: string; file: string }

export interface Signal {
  /** Stable key used to compare with the baseline, e.g. "step:5", "pageerror:Cannot read…", "http:404:/api/x", "hscroll", "blank". */
  key: string;
  kind: 'step' | 'pageerror' | 'http' | 'hscroll' | 'blank' | 'contrast';
  message: string;
}

export interface Blocker {
  /** Short description of the element that was supposed to be clicked. */
  target: string;
  targetBox: Box | null;
  /** The element actually on top at the click point. */
  blocker: string | null;
  blockerBox: Box | null;
}

export type RunPhase = 'discover' | 'baseline' | 'single' | 'pairwise' | 'isolate' | 'confirm' | 'live';

export interface RunSpec {
  id: string;
  phase: RunPhase;
  viewport: Viewport;
  combo: Combination;
  /** Live mode: no flag mocking, flags come from real Flagsmith for this identity. */
  live?: { identity: string };
  /** What this run is for, shown in the UI ("promo_banner=tall alone"). */
  label: string;
}

export interface RunResult extends RunSpec {
  status: 'pass' | 'fail' | 'error';
  /** Signals that were not present in the baseline for this viewport. */
  newSignals: Signal[];
  signals: Signal[];
  failedStep: number | null;
  failedStepLabel: string | null;
  blocker: Blocker | null;
  shots: StepShot[];
  /** The screenshot that best represents the run (failure point, or the last decisive step). */
  shot: string | null;
  shotStep: number | null;
  durationMs: number;
  eventsBlocked: number;
  /** Product events the app tried to send to Flagsmith (blocked), with the journey step that fired them. */
  eventsSeen?: { name: string; step: number }[];
  /** Flag values as the page actually received them (live runs). */
  servedFlags?: Combination;
}

export interface Finding {
  id: string;
  /** The guilty flag values, usually two: { promo_banner: "tall", sticky_checkout_bar: "on" }. */
  guilty: Combination;
  viewports: Viewport[];
  signalKind: Signal['kind'];
  /** Failure signature (same crash message, or same blocked step) used to group runs. */
  signature: string;
  summary: string;
  /** Representative failing run and the matching baseline run (for the before/after slider). */
  failRunId: string;
  baselineRunId: string;
  confirmRunId: string | null;
  isolationRunIds: string[];
  flaky: boolean;
  /** Each guilty value on its own passes (from the singles phase). */
  aloneOk: Record<string, boolean>;
}

export interface ScanConfig {
  url: string;
  journey: Journey;
  viewports?: Viewport[];
  /** Flags to include. Default: all discovered (capped at 8). */
  flags?: string[];
  concurrency?: number;
  outDir: string;
  flagsmithApiKey?: string;
  flagsmithApiUrl?: string;
  /** Extra checks. contrast: axe-core color-contrast, reporting only violations new compared with the baseline. */
  checks?: { contrast?: boolean };
}

export interface Discovery {
  flags: FlagDef[];
  environmentKey: string;
  flagsApiBase: string;
  /** How the app asks for flags: anonymous /flags/ or identified /identities/. */
  endpoint: 'flags' | 'identities';
  /** Traits the app sends per viewport, e.g. { device: "mobile" }. */
  traits: Partial<Record<Viewport, Record<string, unknown>>>;
  identifies: boolean;
  /** Raw response template from Flagsmith, used to build forced responses with the exact shape. */
  template: any;
}

export type ScanEvent =
  | { type: 'status'; message: string }
  | { type: 'discovered'; discovery: Discovery; plan: { total: number; pairwise: number; singles: number; runs: number; viewports: Viewport[] } }
  | { type: 'run-start'; run: RunSpec }
  | { type: 'run-done'; run: RunResult }
  | { type: 'finding'; finding: Finding }
  | { type: 'experiment-check'; report: ExperimentReport }
  | { type: 'done'; summary: ScanSummary }
  | { type: 'error'; message: string };

export interface MetricCheck {
  id: number;
  name: string;
  event: string;
  /** Passing journey runs in which the app sent this event. */
  firedIn: number;
  status: 'ok' | 'never-fired';
  /** Events the app did send that look like what the metric meant (case or naming). */
  nearMisses: { event: string; reason: string }[];
}
export interface ExperimentReport {
  metrics: MetricCheck[];
  events: { name: string; runs: number; stepLabel: string | null }[];
  passingRuns: number;
  experiments: { id: number; name: string; status?: string; metricNames: string[] }[];
}

export interface ScanSummary {
  runs: number;
  failed: number;
  findings: number;
  eventsBlocked: number;
  durationMs: number;
  totalCombinations: number;
  pairwiseRuns: number;
}
