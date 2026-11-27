# Toggle Wars — Flagsmith Experimentation Hackathon (research notes, gathered 2026-11-24)

Source: https://www.wemakedevs.org/hackathons/flagsmith (+ /schedule, /rules, /resources)

## Event
- Organiser: WeMakeDevs. Sponsor: Flagsmith. Online, free, worldwide. ~3,710 registered.
- Hacking: **Nov 26, 8:00 AM IST → Nov 29, 8:00 PM IST** (~3.5 days). No late submissions.
- Webinar with Flagsmith team: Nov 23 (already happened — recording on WeMakeDevs YouTube).
- Head start allowed (you may build before the start).
- Teams of 1–4; one project per team; every member must register.
- Submission: public GitHub repo + README (setup steps + how Flagsmith is used) + short demo video.
- AI coding tools allowed; you must understand/explain your code. Flagsmith must be a core part.
- Enter exactly one track. Help: Flagsmith Discord https://discord.gg/hFhxNtXzgm

## Tracks & prizes ($5K total)
| Track | Prize | Ask | Judges look for |
|---|---|---|---|
| 01 Test Something Real | $2,000 | Build an app and run a real A/B test with Flagsmith Experimentation. Simulated traffic is fine (FAQ: "script the visits and events"). | Clear hypothesis, versions behind a flag, metric from real events, explainable results. "One experiment done well beats many features." |
| 02 AI Agents and Feature Flags | $1,000 | Agent/tool that works with Flagsmith for you. | Uses CLI/API/MCP, saves real time, **human approves changes**, clear output. |
| 03 Build on Open Source Flagsmith | PS5 + GTA 6 | Self-host Flagsmith and build around it: integration, dashboard, plugin, starter template. | Self-hosted, integrations/plugins, dev tools, easy for others to reuse. |
| Bonus | AirPods | Random draw among people who star Flagsmith on GitHub. | — |

Example ideas listed by organisers (to avoid duplicating):
- T1: 3- vs 6-field signup; annual vs monthly first; setup quiz vs dashboard; landing headlines; empty vs sample-data first screen.
- T2: feature request → flagged rollout; PR reviewer wrapping risky code in flags; stale-flag removal PR agent; roll out winner after human approval; bot explaining which flags a user sees.
- T3: VS Code inline flag values; terminal dashboard toggling flags; one-command Docker + sample app; framework starter template; admin-panel plugin.

Scorecard (all tracks): Use of Flagsmith · Impact · Creativity · Demo video.

Track 01 tip: only ~4 days of data → pick a metric that fires early (click / first action).

## Flagsmith core
- Open-source (BSD-3) feature flag + remote config platform. Repo: github.com/Flagsmith/flagsmith (~8.9k stars). Backend Python/Django, React frontend, Postgres, Redis (likely; repo has `api/`, `frontend/`, `mcp/`, `experimentation/`). Repo includes AGENTS.md / CLAUDE.md.
- Hierarchy: Organisation → Project → Environment. Features are project-level; state/value per environment.
- Flags: boolean + optional typed value (string/int/bool/JSON) = remote config. Multivariate flags = weighted variants (A/B/n), bucketed deterministically per identity.
- Identities (per environment) with traits (bool/string/int/float). Segments = ordered trait rules. Precedence: identity override > segment override > environment default.
- Evaluation modes: remote (API call per eval), local (SDK polls environment doc every 60s, in-process eval; server key), offline (file from CLI), default-flag handler fallback. Edge Proxy (self-hosted container) and managed Edge API.
- Other features: scheduled flags, change requests, release pipelines, audit logs, RBAC, feature versioning, stale-flag detection, flag dependencies, code references, tags, feature health.
- SDKs — client: JS, React, Next.js, Android, iOS, Flutter. Server: Python, Java, .NET, Node (`@flagsmith/nodejs`), Ruby, PHP, Go, Rust, Elixir. OpenFeature providers for most.
- APIs: **Flags API** (edge.api.flagsmith.com/api/v1/, `X-Environment-Key`; /flags, /identities, /traits, /environment-document) and **Management/Admin API** (api.flagsmith.com, `Authorization: Api-Key <key>`; OIDC token exchange for CI). OpenAPI spec `openapi.yaml` in repo.
- Integrations: Amplitude, Mixpanel, Segment, Heap, Adobe, RudderStack; Datadog, New Relic, Grafana, Prometheus, Dynatrace, AppDynamics, Sentry; Jira, GitHub, Slack, ServiceNow; Terraform provider; Backstage plugin; identity webhook (HMAC-SHA256 `X-Flagsmith-Signature`); LaunchDarkly importer.
- Self-host: `docker-compose up` from repo compose file → UI on http://localhost:8000. Also Helm/K8s, OpenShift operator, AWS/GCP guides. Prometheus metrics, OTLP.
- Pricing (Cloud): Free = 50k requests/mo, 1 team member, unlimited flags/envs/identities/segments, 100k users in experiments. Self-host OSS is free.

## Developer tooling (relevant to Track 02)
- **CLI v2** (github.com/Flagsmith/flagsmith-cli): install `irm .../install.ps1 | iex` (Windows), brew, curl `get.flagsmith.com`, or `npm i -g @flagsmith/cli`. Commands: `flagsmith login`, `init`, `project list`, `environment list`, `feature create/get`, `feature variant add`, `flag list/enable`, `evaluate --identity`, `eval --js`, `eval <feature> --test` (CI gate), `environment document`, `flagsmith api <path> [--input -]` (raw Management API). `--json/--jq`. GitHub Action `Flagsmith/setup-cli` with OIDC.
- **MCP server** (early access): remote `https://mcp.flagsmith.com` (OAuth or Api-Key) or local stdio via `uvx --from "git+https://github.com/Flagsmith/flagsmith.git@main#subdirectory=mcp" flagsmith-mcp`. Claude Code: `claude mcp add --transport http flagsmith https://mcp.flagsmith.com`. ~40 tools (flags, features, segments, multivariate options, projects, envs, experiments/metrics beta). Enterprise-only tools: change requests, release pipelines, custom roles. **Per Flagsmith's own setup prompt, the MCP server cannot start experiments** → use CLI/API for that.
- Terraform provider, Backstage plugin, OpenAPI spec.

## Experimentation (new, BETA) — the hackathon's centrepiece
- A/B testing on top of multivariate flags. Bayesian stats engine. Managed warehouse (ClickHouse-based, Cloud) or BYO ClickHouse/Databricks/PostgreSQL (Cloud: Scale-Up/Enterprise only; self-hosted: no restriction). Snowflake/BigQuery "coming soon".
- Prereqs: connected warehouse (Environment Settings → Warehouse), multivariate flag with a **key/label on every variation** (control = the flag's own value), a metric. One active experiment per flag; flag locked while running; ended experiments can't restart.
- Metric: name, event name (case-sensitive), aggregation (occurrence / count / sum / mean of `value`), direction (up/down/informational). Experiment expected direction per metric: increase / decrease / should-not-increase / should-not-decrease (goals vs guardrails).
- Traffic: rollout % of identities enter the experiment; variant split sums to 100; deterministic bucketing by identity.
- Stats: lift, 95% credible interval, chance to beat control. Winning >95%, losing <5%, else inconclusive. Shows "collecting data" until each arm has ≥50 identities and ≥5 conversions. SRM check from 100 identities. Identities seen in >1 variant are quarantined. Results recomputed periodically; manual refresh allowed once per 5 min.
- SDK event support (min versions): JS/React `@flagsmith/flagsmith` 12.4.0, Python `flagsmith` 6.3.0, Java 8.2.0, Node `@flagsmith/nodejs` 9.1.0, Go v5.3.0, Flutter 6.2.0.
  - Init with events enabled (`enableEvents: true` / `enable_events=True` / `WithEvents`).
  - Exposure: `getExperimentFlag(name)` (React `useExperiment`), or defer with `trackExposureEvent` when `flag.experiment.inExperiment`.
  - Conversion: `trackEvent(name, { value })` / `track_event(name, identifier=, value=)`.
  - Events batched every ~10s → must flush/close before exit (Python short scripts: `EventProcessorConfig(max_buffer_items=1)`). Events >10 days old or >24h future rejected; batches >2 MiB rejected. Users must be identified; conversions count only after first exposure.
- Management API endpoints (from the setup-with-agent prompt):
  - `GET  api/v1/environments/<env key>/warehouse-connections/`
  - `POST api/v1/environments/<env key>/experiment-metrics/` `{"name","aggregation":"occurrence","direction":"up","definition":{"version":1,"event":"<event>"}}`
  - `POST api/v1/environments/<env key>/experiments/` `{feature, name, hypothesis, metrics:[{metric, expected_direction}], experiment_rollout:{enabled, rollout_percentage, feature_state_value, multivariate_feature_state_values:[{multivariate_feature_option, percentage_allocation}]}}`
  - `POST .../experiments/<id>/start/`, `POST .../experiments/<id>/results/refresh/`, `GET .../experiments/<id>/results/`
  - Dashboard link: `<dashboard>/project/<pid>/environment/<env key>/experiments/<id>`
- Self-hosted experimentation: set `EXPERIMENTATION_ENABLED=true` on the API; Docker Compose includes the experimentation services + local ClickHouse; "Flagsmith database" (Postgres) warehouse option is for evaluation only. Events URL locally: `http://localhost:8000/api/` (SDK appends `v1/events`). Production BYO needs ingestion-server + Kafka + warehouse-delivery.
- Coding-agent setup prompt: https://docs.flagsmith.com/experimentation/set-up-with-a-coding-agent — asks what to test/success metric, checks SDK, uses CLI v2 + `flagsmith api`, creates flag/metric/experiment, shows code plan for approval, starts the experiment, optionally simulates a few hundred users and refreshes results.

## Resource links
- Experimentation docs: https://docs.flagsmith.com/experimentation (subpages: connect-a-warehouse, create-metrics, create-an-experiment, run-an-experiment, analyse-an-experiment, statistics, self-hosting, example-paypal-button)
- Agent setup prompt: https://docs.flagsmith.com/experimentation/set-up-with-a-coding-agent
- Demo video: https://screen.studio/share/zGVJ4wBv · Demo app: https://github.com/Flagsmith/experimentation-demo-app (returned 404 to our fetcher — may be private/moved)
- Getting started: https://docs.flagsmith.com/getting-started/feature-flags
- Self-host Docker: https://docs.flagsmith.com/deployment-self-hosting/hosting-guides/docker#experimentation · Helm: https://docs.flagsmith.com/deployment-self-hosting/hosting-guides/kubernetes-openshift#experimentation
- WeMakeDevs A/B guide: https://www.wemakedevs.org/blogs/how-to-run-a-real-ab-test-with-flagsmith-experimentation
- MCP: https://docs.flagsmith.com/integrating-with-flagsmith/mcp-server · CLI: https://docs.flagsmith.com/integrating-with-flagsmith/CLI
- Try Flagsmith: https://app.flagsmith.com · Discord: https://discord.gg/hFhxNtXzgm

## Second research pass (2026-11-24)

### Experiment API details (from repo source, via prior-art scan)
- `GET /api/v1/environments/{env_key}/experiments/{id}/results/` → `{results: null | {as_of, last_error_at, refresh_requested_at, is_final, payload}}`
- `payload`: `srm_p_value`, `exposures_timeseries`, `metrics[]` each with `metric_id`, `variants{key:{n,sum,sum_squares}}`, `inference{key:{lift,ci_low,ci_high,chance_to_win}|null}`, `conversions_timeseries`.
- `lift` is relative (0.12 = +12%); interval is 95%; `chance_to_win` is vs control only. Method is a normal approximation (delta method), so numerically close to 1 − one-sided p-value.
- Other endpoints: `.../exposures/`, `.../results/refresh/` (once per 5 min), `start/`, `pause/`, `complete/`, `rollout/`.
- MCP server exposes experiment/metric CRUD, results and exposures, but NOT start, pause, complete, rollout or refresh.
- Ending an experiment freezes results and unlocks the flag; a new experiment can then be created on the same flag.
- UI shows a "roll it out" banner at 95% chance to beat control; "Collecting data" below 50 identities (or 5 conversions) per arm.
- Free Cloud plan: conflicting sources on whether Experimentation is included (pricing lists "100k users in experiments" on Free, but "A/B and MVT testing" from Start-Up). One participant README says free tier works. Must test. Managed warehouse's first event can take up to a few hours.

### Prior art
- Flagsmith has no visual/no-code variant editor; its own post lists that as a con: https://www.flagsmith.com/blog/best-ab-testing-software
- Competitors with AI visual editors: GrowthBook (AI Mode), Optimizely (Opal), VWO (Editor Copilot). PostHog argues coding agents are replacing no-code.
- Flagsmith already published: prompt-to-experiment (CLI), run-locally prompt, MCP server, CLI agent blog (Oct 13, 2026), stale-flag cleanup prompt.
- Track 02 "prompt-to-experiment" is crowded: public repos `flagpilot` (x3), `ExpAgent`, `flagforge`.
- Guess-the-winner games: GuessTheTest (real case studies), Lukas Vermeer's "So You Think You Can Test?" (simulated data, hidden truth). None found that compares readout formats (p-value vs win probability) and scores decisions.
- Studies: KTH thesis (39 people) found no difference between Bayesian and frequentist readouts; McShane & Gal (2016) found the 0.05 threshold swings choices from ~90% to ~50%.
- Webinar (Nov 23): Kunal Kushwaha with Bakir Mehremic and Jakob Holmgren of Flagsmith: https://www.youtube.com/live/wm2mKxQDpHQ

### What has won past WeMakeDevs hackathons
- Winners are on each event's `/projects` page. Narrow, concrete tools in a named domain; sponsor tech is the runtime; live URL + video + clear README.
- Recurring winners: SRE/on-call/deploy tools, and "natural language → visual builder" tools.
- None of six sampled winners had real users; they showed real data, benchmarks or human-approval features.
- Only stated judge reason found (SigNoz): "Each of them pointed SigNoz at something real."

### Final ideas (chosen after the above)
- Track 01, "Call It": a betting game where players read an A/B test readout and bet on the true winner. The experiment: p-value + "significant" label vs "chance to beat control". Metric: mean chips won per round; guardrail: game completion.
- Track 02, "Ringside": an agent in a toolbar on your own page. Point at an element, it drafts variants (stored in the flag value), you approve launch, results show on the element, you approve shipping, it opens a PR.

## Open gaps (not verified)
- Experimentation landing page and analyse-an-experiment page not read (fetch errors).
- Whether Free Cloud plan gets the managed warehouse (pricing lists "100k users in experiments" on Free, suggesting yes).
- Demo app repo returned 404.
- Webinar contents (Nov 23) not reviewed.
