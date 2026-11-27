# FlagMatrix — build brief

This file is a handoff. A new session should be able to build the project from this file plus [RESEARCH.md](RESEARCH.md), which holds everything already learned about the hackathon and Flagsmith. Nothing has been built yet: the folder contains only these two files and is not a git repository.

## 1. What we are building

**FlagMatrix finds the bugs that only appear when two feature flags are on at the same time.**

Every flag gets tested on its own before it ships. Nobody tests flag A together with flag B, because the number of combinations explodes. FlagMatrix opens a web app in a headless browser, forces each risky combination of flag values, walks a user journey (for example "add to cart, checkout, pay"), and reports the combinations where the journey breaks. An AI agent investigates each failure, names the guilty pair of flags, and proposes a change in Flagsmith. A person approves it. FlagMatrix applies the change, then re-checks the app against live Flagsmith to prove the bug is gone.

One-line pitch for the video: *"Each of your flags works alone. FlagMatrix tests them together."*

## 2. Hackathon constraints

- **Event:** Toggle Wars, the Flagsmith Experimentation Hackathon (WeMakeDevs + Flagsmith). Page: https://www.wemakedevs.org/hackathons/flagsmith
- **Deadline:** 29 Nov 2026, 8:00 PM IST. Check the clock at the start of the session and plan backwards from it. Aim to have the video recorded at least four hours before the deadline.
- **Track:** Track 02, "AI Agents and Feature Flags" ($1,000). A project enters one track only (Rule 05). Track 03 is skipped.
- **What Track 02 wants:** uses the Flagsmith CLI, API or MCP server; saves real time; a human approves changes; clear output. The organisers' tip: be deliberate about "what the agent does on its own and where it stops to ask a person".
- **Scorecard:** use of Flagsmith, impact, creativity, demo video.
- **Submission:** public GitHub repo, README with setup steps and how Flagsmith is used, short demo video. AI coding tools are allowed. Flagsmith must be a core part of the project.
- **What has won these hackathons before:** narrow, concrete tools where the sponsor's product is load-bearing, shown working on something real, with a clear video and README.

## 3. Product walkthrough

Four screens, in order. Design bar: clean and calm, in the style of Linear or Vercel. Light and dark themes if time allows; pick one and do it well otherwise.

1. **Start.** One field: the app URL. Optional: a journey (section 5.3) and a Flagsmith Management API key. Without the key, FlagMatrix can still scan on/off states; with it, it also reads variants and can apply fixes.
2. **Live scan.** A grid of cards, one per browser run, each filling in with a real screenshot as it finishes (desktop and mobile). A header shows the coverage stat, for example "144 combinations → 10 runs, every pair of flag values covered", and a counter "0 test events sent to Flagsmith". Failed cards turn red as they land.
3. **Findings.** For each bug:
   - a flag-by-flag grid (heatmap) with the guilty pair's cell in red;
   - a before/after slider: the working baseline screenshot against the broken one, with a red box drawn on the blocked or broken element;
   - a plain-language explanation ("On mobile, the tall promo banner covers the Pay button when the sticky checkout bar is also on");
   - the agent's activity log: what it re-ran and what it looked up in Flagsmith.
4. **Approval.** The agent's proposed change shown as a diff (flag, environment, old value → new value), with Approve and Dismiss. After Approve: status moves through "Applying in Flagsmith" → "Re-checking against live Flagsmith" → "Verified fixed", with the fresh screenshot. An Undo button restores the previous value.

## 4. Scope

### Must have
- Demo shop app with two planted cross-flag bugs (section 6).
- Scan engine: flag interception, pairwise combinations, journey runner, checks, guilty-pair isolation (section 5).
- Studio web UI with the four screens above, streaming progress live.
- AI agent that investigates failures and proposes a fix, with no ability to write (section 5.6).
- Human approval, real write to Flagsmith, live re-check, undo.
- README and demo video.

### Stretch, in this order
1. One experiment check: the app fires event `purchase_click` but the Flagsmith metric expects `checkout_completed`. Event names are case-sensitive and a mismatch fails silently.
2. Zero-config mode: no journey given, so just load the page and run the page-level checks.
3. `flagmatrix scan --url ... --flow ...` command that exits non-zero on a failure, for CI.
4. Accessibility contrast check with axe-core, reporting only violations that are new compared with the baseline.
5. Deploy the demo shop to a public URL.

### Do not build
- Accounts or login for FlagMatrix itself.
- A GitHub bot or pull-request integration.
- "Risk prioritisation" of flags, staging-versus-production drift detection, or a full experiment auditor.
- Three ranked remediation strategies. Two options are enough: a targeted change, or turning one flag off.
- An AI call per screenshot. The model is called only on failures.

### What to cut first if behind
CLI → experiment check → contrast check → MCP (fall back to the Management API) → zero-config mode. Never cut the approval and re-check loop; it is the centre of the demo.

## 5. How it works

### 5.1 Forcing flag values without touching the app
Flagsmith's browser SDK fetches flags over HTTP. Playwright intercepts those calls.

- Route the Flags API calls (`.../api/v1/flags/` and `.../api/v1/identities/`). Match on the path, not the host, so self-hosted Flagsmith works too.
- Let the real request through with `route.fetch()`, then edit the JSON for the flags in the current combination and return it with `route.fulfill()`. Editing a real response keeps the shape exactly right.
- The first pass-through also tells FlagMatrix which flags exist, so a first scan needs only a URL.
- Block event and analytics calls (the SDK posts events to `.../v1/events`) by answering them locally, and count them for the "0 test events sent" counter. Keep blocking them during the live re-check too, so test sessions never reach experiment data.
- Use a fresh browser context for every run so the SDK's local cache cannot leak state between runs.
- Known limit, to state in the README: this works for apps that fetch flags in the browser. Apps that evaluate flags on the server are out of scope.

### 5.2 Which combinations to run
1. **Baseline:** the environment's current values. If this fails, stop and say so.
2. **Singles:** each flag changed on its own. This is the evidence for "every flag works alone".
3. **Pairwise set:** the smallest set of runs in which every pair of flag values appears together at least once (a covering array, greedy generation is fine, about 50 lines). Values per flag: off, on, and each variant for multivariate flags.

Every run happens at two viewports: 1440×900 and 390×844. Cap a scan at about 8 flags; let the user untick flags on the start screen. Say in the UI and README that pairwise coverage does not catch bugs that need three flags.

### 5.3 The journey is the test
A journey is a short JSON list of steps: `goto`, `click` (by visible text or selector), `fill`, `expect` (text visible). The scan passes a combination only if the journey completes.

A run fails when any of these is true and was not true in the baseline:
- a journey step cannot complete (Playwright reports the element that blocks a click; also read `document.elementFromPoint` at the target's centre to get the blocker and both bounding boxes for the red box);
- an uncaught page error, or a blank page;
- a request the page made returned 4xx or 5xx;
- the page scrolls horizontally.

Comparing with the baseline is what keeps false alarms down. Do not flag overlaps in general; sticky headers and dropdowns overlap on purpose.

### 5.4 Finding the guilty pair
For a failed run, put the flags back to baseline one at a time. A flag whose reset does not fix the failure is cleared. Run the remaining minimal set once on its own to confirm, and run the failure a second time to rule out flakiness. The result feeds the heatmap and the explanation.

### 5.5 Flagsmith access
- **Reads without a key:** flag names and current values come from the intercepted SDK response.
- **Reads with a Management API key:** variants of multivariate flags, segments, experiments and metrics.
- **Writes:** only after a human approves, and only from server code.
- **Which interface:** try the Flagsmith MCP server first (`https://mcp.flagsmith.com`, accepts an API key). Give it one hour. If authentication or a needed tool is a problem, use the Management API (`https://api.flagsmith.com/api/v1/`, header `Authorization: Api-Key <key>`) or the CLI's `flagsmith api <path>`. All three count for the track. MCP tool names already confirmed to exist: `list_project_features`, `update_feature_state`, `create_segment_override`, `list_experiments`, `get_feature_code_references`.
- The exact Management API paths for feature states and variants were not confirmed in research. Read them from `openapi.yaml` in the Flagsmith repo or explore with `flagsmith api`.

### 5.6 The agent and where it stops
The model runs after the scan, once per finding, with read-only tools:
- `get_run` (evidence for a run: failed step, errors, blocker element, screenshots),
- `rerun_combination` (flags, viewport),
- Flagsmith reads (feature details, variants, segments, experiments),
- `propose_fix` (ends its turn).

**The model has no write tool.** The approval boundary is enforced in code: only the server's approve endpoint can change Flagsmith, and only with the exact change the person saw. Say this in the README and the video; it is the answer to the track's main question.

Fix options the agent may propose:
- turn one flag off in this environment, or set it to a different variant;
- a segment override, **only if** the app identifies users and sends a trait the segment can match (for example `device=mobile`). Segments match identity traits, not screen size, and overrides do not reach anonymous users. If no such trait exists, the agent must not propose this.

After approval: apply the change, then re-run the failing combination with flag mocking off so the values come from live Flagsmith. The API can take a few seconds to reflect a write, so retry for up to about 15 seconds before reporting a result. Store the previous value for Undo.

Show every tool call the agent makes in the activity log. A visible, working agent matters because this is the agents track.

## 6. Demo shop app

A small, good-looking shop with a three-step checkout, using the real `@flagsmith/flagsmith` browser SDK against a real Flagsmith environment. It identifies the user and sends a `device` trait.

| Flag | Type | Values |
|---|---|---|
| `promo_banner` | multivariate | off, `short`, `tall` |
| `sticky_checkout_bar` | boolean | off, on |
| `new_checkout_form` | boolean | off, on |
| `express_pay` | multivariate, JSON config | off, `standard`, `one_tap` |
| `dark_mode` | boolean | off, on |
| `free_shipping_bar` | boolean | off, on |

That is 144 combinations per viewport; pairwise needs roughly 10 runs.

Planted bugs. Each flag involved must pass on its own:
1. **Mobile only:** `promo_banner=tall` is pinned to the bottom of the screen on mobile, and so is `sticky_checkout_bar`. Together the banner covers the Pay button. Alone, each is fine.
2. **Crash:** the `one_tap` config for `express_pay` lacks a field that only `new_checkout_form` reads. Together the checkout page throws and goes blank. Alone, each is fine.

Be open in the README and video that these bugs are planted. Include combinations that pass.

## 7. Suggested structure

TypeScript throughout, npm workspaces:

- `engine/`: Playwright runner, interception, combination generator, checks, isolation. No UI code, so a CLI can wrap it later.
- `server/`: runs scans, streams progress over server-sent events, hosts the agent, owns the approve and undo endpoints.
- `studio/`: React UI.
- `demo-shop/`: the target app.

For the model, use Claude through the Anthropic SDK with the model name in an environment variable; load the `claude-api` skill before writing that code. Keep all keys in `.env`, add `.env` to `.gitignore` before the first commit, and provide `.env.example`.

## 8. Build order

1. **De-risk first (about one hour).** Do these before any real code; each one could change the plan.
   - Intercept the real SDK's flag calls in Playwright and force a value. Confirm the request paths and response shape.
   - Confirm the events path and that blocking it works.
   - Change a flag through MCP or the Management API and read it back.
   - Check whether the free Cloud plan includes Experimentation (needed only for stretch item 1). Self-hosting with docker-compose is the fallback.
2. **Demo shop** with the six flags and two bugs, wired to real Flagsmith.
3. **Engine:** runner and interception → checks → pairwise → isolation. Prove it finds both bugs from the command line before building UI.
4. **Server and Studio:** live scan grid first, then findings, then approval.
5. **Agent, approve, apply, re-check, undo.**
6. **Polish** the four screens; then stretch items in order.
7. **README, video, submit.**

`git init` at the start and commit after each step. The repo must be public on GitHub by submission; ask the user before creating or pushing to it.

## 9. Needed from the user

- A Flagsmith account with a project and environment for the demo shop: the client-side environment key and a Management API key. The user creates the account and keys themselves.
- An API key for the model provider.
- Whether they are solo or in a team, and how many hours they can give, so the stretch list can be sized.
- Go-ahead before creating the public GitHub repo.

## 10. Demo video outline (about two minutes)

1. **Hook, 20 s.** The shop works. Flip each flag in Flagsmith one at a time; everything still works. "Six flags, 144 combinations. Nobody tests them together."
2. **Scan, 35 s.** Paste the URL, press Scan. Screenshots stream in. "144 combinations, 10 runs, every pair covered." Two cards turn red.
3. **Findings, 30 s.** Heatmap, slider with the red box on the covered Pay button, the agent's log, the plain-language cause.
4. **Stop and approve, 35 s.** The agent stops with a proposed change. Approve. Show the change in the real Flagsmith dashboard. FlagMatrix re-checks against live Flagsmith: "Verified fixed". Show Undo exists.

## 11. Not yet verified

- The interception approach against the real SDK (step 1 of the build).
- Exact Management API paths for feature states, variants and segment overrides.
- Whether an MCP tool lists experiment metrics. Another agent named `list_metrics`; there is no record of it in the research.
- Whether the free Cloud plan includes Experimentation.
- Whether the name "FlagMatrix" or a similar tool already exists. Spend ten minutes searching before naming the repo.
