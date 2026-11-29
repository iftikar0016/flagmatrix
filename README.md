# FlagMatrix

**Each of your flags works alone. FlagMatrix tests them together.**

FlagMatrix finds the bugs that only appear when two Flagsmith feature flags are on at the same time. It opens your web app in a headless browser under each risky combination of flag values, walks a user journey ("add to cart, checkout, pay"), and reports the combinations where the journey breaks. An AI agent then investigates each failure, checks in Flagsmith who is affected right now, and proposes one change in Flagsmith. **It stops there.** A person approves, FlagMatrix writes the change to Flagsmith, and re-checks the app against live Flagsmith to prove the bug is gone. One click undoes it.

Built for Toggle Wars, the Flagsmith hackathon, **Track 02: AI Agents and Feature Flags**.

**▶ Demo video (2:31): https://youtu.be/xHmFdvSSZd8**

[![FlagMatrix demo video: each flag passes, together they break checkout](docs/video-thumbnail.png)](https://youtu.be/xHmFdvSSZd8)

![A finding: each flag passes alone, together they block checkout on mobile; 12 of 20 live users are affected and the fix waits for approval](docs/findings-proposal.png)

## Why

Every flag gets tested before it ships, but nobody tests flag A together with flag B: six flags with two or three values each already make 144 combinations per screen size. The bugs live in those combinations, and they reach real users through ordinary rollouts: one team ships a sticky "Pay" bar to mobile, another A/B tests a tall promo banner, and on a phone the banner now covers the Pay button for half of mobile users.

## What it does, step by step

1. **Discover.** Load the app once. FlagMatrix sees the Flagsmith SDK's flag request, learns every flag, how the app identifies users and which traits it sends. With a Management API key it also reads every multivariate variant.
2. **Baseline.** Run the journey with today's environment defaults (what an anonymous visitor gets). This must pass, and everything else is compared with it, so sticky headers or a pre-existing 404 never raise false alarms.
3. **Every flag alone.** Change each flag value on its own. This is the evidence that each flag works by itself.
4. **Pairwise.** Run the smallest set of combinations in which every pair of flag values appears together at least once (a covering array): **144 combinations → 9 runs**, at 1440×900 and 390×844.
5. **Isolate.** For each failure, put flags back to baseline one at a time. A flag whose reset doesn't fix the failure is cleared. What remains is the guilty pair, confirmed by running it alone and repeating the original failure.
6. **Investigate (agent).** For each finding the agent reads the evidence, reads the flags' configuration in Flagsmith, checks which real users get the pair right now, re-runs the app with its candidate fix, and proposes one change.
7. **Approve, apply, re-check, undo.** A person sees the exact diff and approves it. FlagMatrix writes it, then asks live Flagsmith again (retrying while the change propagates) and runs the journey as the previously affected users, with no mocking. Undo restores the previous state.

### The Studio

![The scan: 144 combinations, 9 pairwise runs, and the interaction matrix with the two guilty pairs lit up](docs/scan.png)

- **Interaction matrix.** Every cell is one pair of flag values, desktop below the diagonal and mobile above it. Cells fill in as browser runs finish, turn amber when a pair has only been seen in failing runs, and turn red once isolation proves the pair guilty. Hover any cell to see its runs.
- **The proof, in one line.** Each finding shows the screenshot of flag A alone (passes), flag B alone (passes) and both together (fails), cropped to the spot where it breaks.
- **Before and after.** Today's flags against the guilty pair in a phone or browser frame, with the blocking element boxed in red and the click target dashed.
- **How the scan isolated it.** The failing run's flags, put back one at a time: struck through when the failure stays, red when the journey passes without it.
- **Who is affected, live.** 20 probe identities per screen size, asked from the real Flags API before and after the fix.

![Approved, applied in Flagsmith, re-checked live: 12 affected sample users become 0](docs/verified.png)

A run fails when, compared with the baseline, a journey step cannot complete (FlagMatrix reports which element covered the click target), the page throws or goes blank, a request returns 4xx/5xx, the page scrolls sideways, or (optional) axe-core finds low-contrast text that the baseline did not have.

### Experiment check

FlagMatrix already sees every event the app tries to send to Flagsmith, because it blocks them. After the scan it reads the environment's experiment metrics (Management API `environments/{key}/experiment-metrics/`) and flags any metric whose event never fires in a passing journey. In the demo, the "Checkout conversion" metric listens for `checkout_completed`, but the shop sends `purchase_click` when you pay: event names are case-sensitive and the mismatch fails silently, so the experiment would read zero conversions forever.

## How Flagsmith is used

Flagsmith is the runtime of the whole tool, not an integration on the side:

| What | Flagsmith interface | Where |
|---|---|---|
| Demo shop reads its 6 flags, identifies each visitor with a `device` trait | `@flagsmith/flagsmith` browser SDK (12.6) | [demo-shop/src/flags.ts](demo-shop/src/flags.ts) |
| Force flag values per run | Playwright intercepts the SDK's `POST /api/v1/identities/` (or `/flags/`), matched on path so self-hosted Flagsmith works, and answers with the real response shape | [engine/src/runner.ts](engine/src/runner.ts), [engine/src/flags-response.ts](engine/src/flags-response.ts) |
| Never pollute experiment data | The SDK's event (`events.api.flagsmith.com/v1/events`) and analytics calls are answered locally and counted: the Studio shows "0 test events sent to Flagsmith" | same |
| Baseline values | Flags API `GET /api/v1/flags/` with the app's own environment key | [engine/src/discover.ts](engine/src/discover.ts) |
| Variants of multivariate flags | Management API `projects/{id}/features/{id}/mv-options/` | [engine/src/flagsmith-admin.ts](engine/src/flagsmith-admin.ts) |
| Agent's reads: features, segments, variants, experiments, metrics | **Flagsmith MCP server** (`https://mcp.flagsmith.com/mcp`, `Api-Key` auth), filtered to an allowlist of tools annotated `readOnlyHint` | [server/src/mcp.ts](server/src/mcp.ts) |
| Who is affected right now | Flags API `POST /api/v1/identities/` for 20 fixed probe identities per screen size, with the traits the app sends | [engine/src/live.ts](engine/src/live.ts) |
| The approved write, and Undo | Management API `PUT /api/__future__/environments/{env}/features/{id}/`: environment default, variant weights and segment overrides in one document, compatible with v2 feature versioning | [server/src/apply.ts](server/src/apply.ts) |
| Live re-check | The app runs with real flags from Flagsmith as the previously affected identities | [server/src/apply.ts](server/src/apply.ts) |
| Experiment metric check | Management API `experiment-metrics/` and `experiments/`, compared with the SDK's blocked `trackEvent` payloads | [engine/src/experiments.ts](engine/src/experiments.ts) |
| Demo setup | Management API creates the flags, variants, segments and an experiment metric | [scripts/seed-flagsmith.ts](scripts/seed-flagsmith.ts) |

## Where the agent stops

This is the track's central question, so it is enforced in code, not in the prompt:

- **The model has no write tool.** Its tools are: `get_run`, `rerun_combination` (real browser), `get_feature_state` (read), `get_app_traits`, `check_live_exposure`, read-only Flagsmith MCP tools, and `propose_fix`. `propose_fix` only records a proposal.
- **Only `POST /api/scans/:id/proposals/:pid/approve` writes to Flagsmith**, and it carries only the proposal id. The server writes exactly the before→after document the person saw. If the flag changed in Flagsmith since the proposal, nothing is written.
- **Allowed fixes are narrow:** turn one flag off, serve one variant of a multivariate flag, or a segment override. A segment override is rejected in code unless the app identifies users *and* sends every trait the segment matches (segments match identity traits, not screen sizes, and never reach anonymous users).
- **What it does on its own:** read the evidence, read Flagsmith, check live exposure, re-run the app with a candidate fix. **What it asks for:** any change to Flagsmith.
- If the model is unavailable, a built-in rules engine uses the same tools and stops at the same boundary.

Every tool call is shown in the Studio's activity log with its source (Flagsmith MCP, Flagsmith API, browser, model).

## The demo shop and its planted bugs

`demo-shop/` is a small React shop ("Pebble Goods") with a three-step checkout, wired to a real Flagsmith environment. **The two cross-flag bugs are planted on purpose**, and each flag involved passes on its own:

| Flag | Type | Values | Live state after `npm run seed` |
|---|---|---|---|
| `promo_banner` | multivariate | off, short, tall | short; **tall for 50%** of users (A/B test) |
| `sticky_checkout_bar` | boolean | off, on | off; **on for segment `mobile_users`** (`device = mobile`) |
| `new_checkout_form` | boolean | off, on | off; **on for segment `new_checkout_beta`** (50% split) |
| `express_pay` | multivariate JSON config | off, standard, one_tap | standard; **one_tap for 30%** |
| `dark_mode` | boolean | off, on | off |
| `free_shipping_bar` | boolean | off, on | on |

1. **Mobile only:** the tall banner is pinned to the bottom of the screen on phones, and so is the sticky checkout bar. Together the banner covers the Pay button. With the seeded rollouts, about 12 of 20 sample mobile users hit this.
2. **Crash:** the `one_tap` config has no `providers` field, which only the new checkout form reads. Together the checkout page throws and goes blank on every screen size.

Most combinations pass; the Studio shows all of them.

3. **Experiment metric:** the seeded metric "Checkout conversion" listens for `checkout_completed`; the shop sends `purchase_click`.

## Setup

Requirements: Node 20+, a free Flagsmith account, and (optional) an Anthropic API key for the agent.

```bash
git clone https://github.com/iftikar0016/flagmatrix.git && cd flagmatrix
npm install
npx playwright install chromium
cp .env.example .env
```

Fill in `.env`:

| Variable | Where to get it |
|---|---|
| `FLAGSMITH_ENVIRONMENT_KEY` | Flagsmith → your project → environment settings → client-side environment key |
| `FLAGSMITH_API_KEY` | Flagsmith → Organisation settings → API Keys (Management API key) |
| `ANTHROPIC_API_KEY` | console.anthropic.com (optional; without it the built-in rules investigate) |
| `ANTHROPIC_MODEL` | `claude-sonnet-5-5` (default) or `claude-haiku-5-5` for a cheaper, faster agent |

Create the demo flags, variants and segments in your environment:

```bash
npm run seed
```

Run everything with one command:

```bash
npm run dev
```

This starts the demo shop on http://127.0.0.1:5173, the server (API + agent) on http://127.0.0.1:4400 and the Studio on http://127.0.0.1:5180.

Open http://127.0.0.1:5180, keep the prefilled URL, press **Scan**. A scan takes about a minute; each agent investigation one to three minutes depending on the model.

### Command line (CI)

```bash
npm run scan -- --url http://127.0.0.1:5173/ --flow journeys/demo-shop.json
```

Prints every run, the isolated pairs, and exits **1** when a cross-flag bug is found (2 on errors), so it can gate a pipeline. `--json` prints a machine-readable report; `--viewports mobile` and `--flags a,b,c` narrow the scan; `--contrast` adds the contrast check. Without `--flow` it only loads the page and runs the page-level checks (zero-config mode, also a checkbox on the Studio's start screen).

### Journeys

A journey is a short JSON list of steps. See [journeys/demo-shop.json](journeys/demo-shop.json):

```json
{ "goto": "/" }
{ "click": "Add Stoneware Mug to cart" }
{ "click": { "role": "button", "name": "Pay now" } }
{ "fill": { "selector": "input[name=email]" }, "value": "ada@example.com" }
{ "expect": "Order confirmed" }
```

## Architecture

```
studio/  React UI ──SSE──▶ server/  Express: scans, agent, approve/undo ──▶ Flagsmith Management API (writes only after Approve)
                               │            └─ agent ──▶ Flagsmith MCP server (read-only tools) + Claude (Anthropic SDK)
                               ▼
                           engine/  Playwright runner, interception, pairwise, checks, isolation, live exposure ──▶ Flags API
                               │
                               ▼
                         demo-shop/  React + @flagsmith/flagsmith SDK
```

TypeScript throughout, npm workspaces. The engine has no UI code; the CLI and the server both wrap it.

## Limits, stated plainly

- Works for apps that fetch flags in the browser with the Flagsmith SDK. Apps that evaluate flags on the server are out of scope.
- Pairwise coverage catches bugs that need two flags. A bug that needs three specific values at once can slip through.
- Up to 8 flags per scan (untick the rest on the start screen).
- Live exposure uses 20 fixed probe identities per screen size (`flagmatrix-probe-mobile-1`…); Flagsmith stores them as identities in the environment.
- The bugs in the demo shop are planted.

## Repository map

| Path | What |
|---|---|
| `engine/` | Scan engine and CLI |
| `server/` | HTTP + SSE API, agent, approve/apply/re-check/undo |
| `studio/` | The UI |
| `demo-shop/` | Target app with six flags |
| `scripts/seed-flagsmith.ts` | Creates the demo flags and segments |
| `spikes/` | De-risking experiments and end-to-end test scripts |
