import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { Browser, Locator, Page } from 'playwright';
import { CORS, FLAGS_PATH, forcedResponse, isEventsCall, servedCombination } from './flags-response.js';
import { SCAN_IDENTITY } from './discover.js';
import {
  VIEWPORTS, type Blocker, type Box, type Discovery, type Journey, type JourneyStep, type RunResult, type RunSpec, type Signal, type StepShot, type Target,
} from './types.js';

export interface RunContext {
  browser: Browser;
  url: string;
  journey: Journey;
  discovery: Discovery;
  shotsDir: string;
  /** Signal keys present in the baseline run for each viewport; anything else is new. */
  baselineKeys?: Partial<Record<string, Set<string>>>;
  checks?: { contrast?: boolean };
}

let axeSource: string | null = null;
const loadAxe = () => (axeSource ??= fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'));

const STEP_TIMEOUT = 4000;

export function stepLabel(step: JourneyStep): string {
  if ('goto' in step) return step.goto ? `Open ${step.goto}` : 'Open the page';
  if ('click' in step) return `Click “${targetText(step.click)}”`;
  if ('fill' in step) return `Fill ${targetText(step.fill)}`;
  return `See “${step.expect}”`;
}
const targetText = (t: Target) => {
  if (typeof t === 'string') return t;
  const named = t.selector?.match(/\[name=["']?([\w-]+)["']?\]/);
  return t.name ?? t.text ?? t.label ?? (named ? `the ${named[1]} field` : t.selector) ?? '?';
};

function locate(page: Page, t: Target): Locator {
  if (typeof t !== 'string') {
    if (t.selector) return page.locator(t.selector).filter({ visible: true }).first();
    if (t.label) return page.getByLabel(t.label).filter({ visible: true }).first();
    if (t.role) return page.getByRole(t.role as any, { name: t.name }).filter({ visible: true }).first();
    t = t.text ?? t.name ?? '';
  }
  return page
    .getByRole('button', { name: t })
    .or(page.getByRole('link', { name: t }))
    .or(page.getByText(t, { exact: true }))
    .filter({ visible: true })
    .first();
}

const normalise = (s: string) => s.replace(/\s+/g, ' ').replace(/\d+/g, 'N').slice(0, 90);

export async function runOne(rc: RunContext, spec: RunSpec): Promise<RunResult> {
  const t0 = Date.now();
  const vp = VIEWPORTS[spec.viewport];
  const ctx = await rc.browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.isMobile, hasTouch: vp.hasTouch, deviceScaleFactor: 1 });
  const signals: Signal[] = [];
  const add = (s: Signal) => { if (!signals.some((x) => x.key === s.key)) signals.push(s); };
  let eventsBlocked = 0;
  let servedFlags: RunResult['servedFlags'];
  let currentStep = -1;
  const eventsSeen: { name: string; step: number }[] = [];

  await ctx.route('**/*', async (route) => {
    const req = route.request();
    let u: URL;
    try { u = new URL(req.url()); } catch { return route.continue(); }
    if (isEventsCall(u)) {
      eventsBlocked++;
      try {
        const body = JSON.parse(req.postData() || '{}');
        for (const ev of body.events ?? []) {
          if (typeof ev?.event === 'string' && !ev.event.startsWith('$')) eventsSeen.push({ name: ev.event, step: currentStep });
        }
      } catch { /* not JSON */ }
      return route.fulfill({ status: 202, headers: CORS, contentType: 'application/json', body: '{}' });
    }
    if (!FLAGS_PATH.test(u.pathname)) return route.continue();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });

    if (spec.live) {
      // Live mode: real Flagsmith decides. Only the identifier is swapped for the probe identity.
      let postData = req.postData() ?? undefined;
      try {
        const body = postData ? JSON.parse(postData) : null;
        if (body && 'identifier' in body) { body.identifier = spec.live.identity; postData = JSON.stringify(body); }
      } catch { /* leave body */ }
      if (u.searchParams.has('identifier')) u.searchParams.set('identifier', spec.live.identity);
      const res = await route.fetch({ url: u.toString(), postData });
      const json = await res.json().catch(() => null);
      if (json) servedFlags = servedCombination(json, rc.discovery.flags);
      return route.fulfill({ response: res, json: json ?? undefined });
    }
    // Forced mode: answer locally with the real response shape and this run's values. No call reaches Flagsmith.
    let identifier = SCAN_IDENTITY;
    try { identifier = JSON.parse(req.postData() || '{}').identifier ?? u.searchParams.get('identifier') ?? identifier; } catch { /* default */ }
    return route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', json: forcedResponse(rc.discovery.template, rc.discovery.flags, spec.combo, identifier) });
  });

  const page = await ctx.newPage();
  const appOrigin = new URL(rc.url).origin;
  page.on('pageerror', (e) => add({ key: `pageerror:${normalise(e.message)}`, kind: 'pageerror', message: e.message }));
  page.on('response', (r) => {
    if (r.status() < 400) return;
    const u = new URL(r.url());
    if (isEventsCall(u)) return;
    const where = u.origin === appOrigin ? u.pathname : u.host + u.pathname;
    add({ key: `http:${r.status()}:${where}`, kind: 'http', message: `${r.request().method()} ${where} returned ${r.status()}` });
  });

  const shots: StepShot[] = [];
  let lastShotUrl = '';
  const snap = async (step: number, label: string) => {
    lastShotUrl = page.url();
    const file = `${spec.id}-${step}.jpg`;
    try {
      await page.screenshot({ path: path.join(rc.shotsDir, file), type: 'jpeg', quality: 72, timeout: 5000 });
      const i = shots.findIndex((s) => s.step === step);
      if (i >= 0) shots.splice(i, 1);
      shots.push({ step, label, file });
    } catch { /* page may be gone */ }
    if (rc.checks?.contrast) await contrast();
  };

  // axe-core color-contrast, once per distinct page in this run
  const checkedUrls = new Set<string>();
  const contrast = async () => {
    const url = page.url();
    if (checkedUrls.has(url)) return;
    checkedUrls.add(url);
    try {
      if (!(await page.evaluate(() => 'axe' in window))) await page.addScriptTag({ content: loadAxe() });
      const nodes = await page.evaluate(async () => {
        const r = await (window as any).axe.run(document, { runOnly: { type: 'rule', values: ['color-contrast'] }, resultTypes: ['violations'] });
        return (r.violations[0]?.nodes ?? []).map((n: any) => ({
          target: String(n.target?.[0] ?? ''),
          text: (document.querySelector(n.target?.[0])?.textContent ?? '').trim().slice(0, 50),
          ratio: n.any?.[0]?.data?.contrastRatio, expected: n.any?.[0]?.data?.expectedContrastRatio,
        }));
      });
      const where = new URL(url).hash || new URL(url).pathname;
      for (const n of nodes) {
        add({ key: `contrast:${where}:${n.target}`, kind: 'contrast', message: `Low contrast on “${n.text || n.target}” (${n.ratio}:1, needs ${n.expected}) on ${where}` });
      }
    } catch { /* page navigated away */ }
  };

  let failedStep: number | null = null;
  let blocker = null as Blocker | null;
  let lastDecisive: number | null = null;
  const steps = rc.journey.steps;

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    currentStep = i;
    const label = stepLabel(step);
    try {
      if ('goto' in step) {
        const target = new URL(step.goto, rc.url).toString();
        await page.goto(target, { waitUntil: 'load', timeout: 20000 });
      } else if ('click' in step) {
        const loc = locate(page, step.click);
        await loc.waitFor({ state: 'visible', timeout: STEP_TIMEOUT }).catch(() => {});
        await loc.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => {});
        await snap(i, label);
        lastDecisive = i;
        try {
          await loc.click({ timeout: STEP_TIMEOUT });
        } catch (e) {
          blocker = await findBlocker(page, loc, targetText(step.click));
          throw e;
        }
      } else if ('fill' in step) {
        if (page.url() !== lastShotUrl) { await page.waitForTimeout(100); await snap(i, label); lastDecisive = i; }
        await locate(page, step.fill).fill(step.value, { timeout: STEP_TIMEOUT });
      } else if ('expect' in step) {
        await page.getByText(step.expect).filter({ visible: true }).first().waitFor({ state: 'visible', timeout: STEP_TIMEOUT + 1000 });
      }
      if (await hasHorizontalScroll(page)) add({ key: 'hscroll', kind: 'hscroll', message: `The page scrolls sideways after “${label}”` });
    } catch (e: any) {
      failedStep = i;
      const reason = blocker?.blocker ? `${blocker.blocker} covers ${blocker.target}` : firstLine(e.message);
      add({ key: `step:${i}`, kind: 'step', message: `Step ${i + 1} “${label}” could not complete: ${reason}` });
      await page.waitForTimeout(150);
      if (await isBlank(page)) add({ key: 'blank', kind: 'blank', message: 'The page went blank' });
      await snap(i, label);
      break;
    }
  }
  if (failedStep === null) await snap(steps.length, 'Journey complete');

  await page.waitForTimeout(50); // let a just-flushed event batch reach the route handler
  await ctx.close();

  const baseline = rc.baselineKeys?.[spec.viewport];
  const newSignals = baseline ? signals.filter((s) => !baseline.has(s.key)) : signals.filter((s) => s.kind !== 'http' && s.kind !== 'hscroll' && s.kind !== 'contrast');
  const shotStep = failedStep ?? lastDecisive;
  const shot = shots.find((s) => s.step === shotStep)?.file ?? shots[shots.length - 1]?.file ?? null;
  return {
    ...spec,
    status: newSignals.length ? 'fail' : 'pass',
    newSignals,
    signals,
    failedStep,
    failedStepLabel: failedStep === null ? null : stepLabel(steps[failedStep]),
    blocker,
    shots,
    shot,
    shotStep,
    durationMs: Date.now() - t0,
    eventsBlocked,
    eventsSeen,
    servedFlags,
  };
}

const firstLine = (m: string) => m.split('\n')[0].replace(/\u001b\[\d+m/g, '').slice(0, 200);

async function hasHorizontalScroll(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1).catch(() => false);
}

async function isBlank(page: Page) {
  return page
    .evaluate(() => {
      const text = (document.body?.innerText ?? '').trim();
      const visible = [...document.body.querySelectorAll('*')].some((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 40 && r.height > 20 && getComputedStyle(el).visibility !== 'hidden';
      });
      return text.length < 5 && !visible;
    })
    .catch(() => false);
}

/** Who is on top of the element we tried to click? Returns both boxes so the UI can draw them. */
async function findBlocker(page: Page, loc: Locator, target: string): Promise<Blocker> {
  const box = await loc.boundingBox({ timeout: 1000 }).catch(() => null);
  if (!box) return { target: `“${target}”`, targetBox: null, blocker: null, blockerBox: null };
  const info = await page
    .evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y) as HTMLElement | null;
      if (!el) return null;
      // climb to the outermost positioned ancestor, which is what a person would call "the banner"
      let top: HTMLElement = el;
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const pos = getComputedStyle(p).position;
        if (pos === 'fixed' || pos === 'sticky' || pos === 'absolute') top = p;
      }
      const r = top.getBoundingClientRect();
      const label = top.getAttribute('aria-label');
      const desc =
        label ||
        top.getAttribute('data-testid') ||
        (top.id ? `#${top.id}` : '') ||
        `${top.tagName.toLowerCase()}${top.classList.length ? '.' + [...top.classList].join('.') : ''}`;
      const lines = (top.innerText || '').split(/\r?\n/).map((s) => s.trim());
      const text = (lines.find((s) => /[a-z]{3}/i.test(s)) || '').slice(0, 60);
      return { desc, box: { x: r.x, y: r.y, width: r.width, height: r.height }, text: label ? '' : text };
    }, { x: box.x + box.width / 2, y: box.y + box.height / 2 })
    .catch(() => null);
  const targetBox: Box = { x: box.x, y: box.y, width: box.width, height: box.height };
  const isSelf = await loc.evaluate((el, b) => {
    const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
    return !!hit && (hit === el || el.contains(hit));
  }, targetBox).catch(() => false);
  if (!info || isSelf) return { target: `the “${target}” button`, targetBox, blocker: null, blockerBox: null };
  return {
    target: `the “${target}” button`,
    targetBox,
    blocker: info.text && info.text !== info.desc ? `the ${info.desc} (“${info.text}”)` : `the ${info.desc}`,
    blockerBox: info.box,
  };
}

export function ensureDir(dir: string) {
  fs.mkdirSync(dir, { recursive: true });
}
