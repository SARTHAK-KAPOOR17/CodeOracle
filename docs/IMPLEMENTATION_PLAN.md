# Implementation Plan — Faultline (10 days)

## How to work with Claude Code (read once)
1. Put `CLAUDE.md` in the repo root and `PRD.md`, `ARCHITECTURE.md`, `IMPLEMENTATION_PLAN.md`, `DECISIONS.md` in `docs/`.
2. Each day: start a **fresh session** → press `Shift+Tab` for **Plan Mode** → paste that day's prompt → review the plan → approve → let it build.
3. Break a day into the numbered steps if the session gets long. Run `/clear` between big steps.
4. After every step: run it yourself, then `git commit`. Never let 1 day become 1 giant commit.
5. When something breaks, give Claude the **exact error + file**, not "it's not working".
6. End of day: ask *"Update the Progress Log at the bottom of docs/IMPLEMENTATION_PLAN.md"*.
7. Understand every decision — interviewers will ask "why".

---

## Day 0 — Manual setup (≈2 hrs, you do this, not Claude)
- [ ] Create GitHub repo `faultline` (public), clone it, add the docs files.
- [ ] **MongoDB Atlas** free M0 cluster → DB user → allow your IP + VM IP → copy URI.
- [ ] **Gemini API key** from Google AI Studio.
- [ ] **GitHub App** (Settings → Developer settings → GitHub Apps → New):
  - Homepage: `http://localhost:5173`
  - Callback URL: `http://localhost:4000/api/auth/github/callback` ✅ "Request user authorization (OAuth) during installation" OFF
  - Setup URL: `http://localhost:4000/api/install/callback` ✅ Redirect on update
  - Webhook URL: your tunnel URL + `/api/webhooks/github` (update later), set a webhook secret
  - Permissions: Contents R/W, Pull requests R/W, Checks R/W, Metadata R
  - Events: Pull request, Installation, Installation repositories
  - Generate private key (.pem) → `base64 -w0 key.pem` → `GITHUB_APP_PRIVATE_KEY_BASE64`
  - Generate client secret
- [ ] Create a **test repo** (`faultline-playground`): small Express app with a few Jest tests + some intentional bugs (null access, missing await, hardcoded fake API key). This is your demo repo for the whole project.
- [ ] Install Docker Desktop, Node 20, Python 3.11, `cloudflared`.
- [ ] (Recommended) Buy a cheap domain and add it to Cloudflare — makes auth cookies + tunnel clean.

---

## Day 1 — Monorepo, Docker Compose, GitHub login
**Goal:** `docker compose up` runs all services; user can log in with GitHub.

**Prompt:**
```
Read CLAUDE.md and docs/ARCHITECTURE.md fully. We are on Day 1.

Task:
1. Scaffold the monorepo exactly as in CLAUDE.md "Repository layout":
   - root package.json with npm workspaces (apps/*, packages/*), shared ESLint + Prettier config
   - apps/web: Vite + React + Tailwind + React Router + TanStack Query. Pages: Landing, Login callback, Dashboard (placeholder)
   - apps/api: Express app with config.js (zod-validated env), pino logger, central error handler, /api/health
   - apps/worker: BullMQ skeleton that connects to Redis and logs "worker ready"
   - packages/shared: queue names + zod job schemas from ARCHITECTURE section 5
   - services/analyzer: FastAPI with config.py (pydantic-settings), /health, X-Internal-Token dependency
2. Dockerfiles for api, worker, analyzer (multi-stage, non-root user) and web (dev).
3. docker-compose.yml: web, api, worker, analyzer, redis. MongoDB is Atlas (MONGODB_URI from .env).
4. .env.example with every variable from ARCHITECTURE section 10. .gitignore covers .env, *.pem, node_modules, __pycache__.
5. GitHub OAuth login (F1.1): /api/auth/github, /api/auth/github/callback, /api/me, /api/auth/logout.
   Use the GitHub App's client id/secret. Upsert User model. JWT in httpOnly cookie (7 days).
   Web: "Login with GitHub" button, protected Dashboard route showing avatar + login.

Do not implement webhooks or analysis yet. Add a Vitest test for the auth callback (mock GitHub) and a pytest for /health.
Finish by listing the exact commands to run and what I should see.
```
**Done when:** ✅ `docker compose up --build` is green ✅ Login works and dashboard shows your avatar ✅ Tests pass.

---

## Day 2 — App install, webhooks, queue
**Goal:** Install app on a repo → repos appear → opening a PR creates a queued job.

**Prompt:**
```
Read CLAUDE.md and docs/ARCHITECTURE.md. Day 2. Day 1 is complete.

Task:
1. packages/shared/github.js: factory using @octokit/app to get an installation-authenticated Octokit (private key from base64 env).
2. Install flow (F1.2): GET /api/install/url and GET /api/install/callback (installation_id, setup_action).
   Link Installation to the logged-in user, fetch accessible repos, upsert Repo docs.
3. Webhook receiver (F1.4) at POST /api/webhooks/github:
   - express.raw() for this route only; verify X-Hub-Signature-256 with crypto.timingSafeEqual -> 401 on mismatch
   - handle installation (created/deleted/suspend), installation_repositories (added/removed), pull_request (opened/synchronize/reopened)
   - for pull_request: upsert Analysis (status queued) with unique key repoId+prNumber+headSha, enqueue 'analysis' job with jobId = that key (F1.5)
   - respond 202 fast; log delivery id
4. Worker: 'analysis' processor that sets status running -> sleeps 2s -> completed (placeholder). attempts 3, exponential backoff (F1.6).
5. REST: GET /api/repos, GET /api/repos/:id/analyses, GET /api/analyses/:id.
6. Web: Dashboard lists repos with a "Connect repository" button (opens install URL); repo page lists PR analyses with status badges (poll every 5s).

Tests: HMAC verification (valid/invalid/missing), duplicate webhook delivery creates only one Analysis.
Tell me how to expose localhost:4000 with cloudflared quick tunnel and where to paste it in the GitHub App.
```
**Done when:** ✅ Open a PR in the playground repo → dashboard shows analysis `queued → running → completed` ✅ Re-delivering the webhook from GitHub's UI doesn't duplicate.

---

## Day 3 — Analyzer: clone, diff, secrets, static analysis
**Goal:** Real findings from Gitleaks + ESLint + Semgrep, saved to Mongo.

**Prompt:**
```
Read CLAUDE.md and docs/ARCHITECTURE.md. Day 3.

Task (services/analyzer):
1. Dockerfile: Python 3.11 slim + git + Node 20 (for ESLint) + gitleaks binary (pinned version) + semgrep (pip).
2. app/git_ops.py: clone with token (`git clone --filter=blob:none`), fetch base & head SHAs, compute changed files + changed line ranges per file (parse unified diff). Temp dir per request, always cleaned up. Never log the token.
3. app/tools/gitleaks.py, eslint.py, semgrep.py: run on changed files only via asyncio subprocess with timeout (60s each), run all three in parallel with asyncio.gather. ESLint: use repo config if present, else a bundled eslint.config.js (recommended rules). Semgrep configs: p/javascript, p/secrets.
   Normalize everything into the Finding Pydantic model (ARCHITECTURE section 7). Gitleaks = critical. Keep only findings on changed lines. Compute fingerprint.
4. POST /v1/analyze returning findings (risk = null for now). Stage timing logs.
5. Worker: replace placeholder — create installation token, call analyzer with INTERNAL_TOKEN, save Issue docs + counts on Analysis, mark completed/failed with error message.

Tests: diff parser on fixture diffs; normalizers on fixture tool outputs (store sample JSON outputs in tests/fixtures). No network in tests.
```
**Done when:** ✅ PR with hardcoded key + bad code → issues stored in Mongo with correct file/line.

---

## Day 4 — LLM review + PR comments
**Goal:** The bot comments on the PR like a senior reviewer.

**Prompt:**
```
Read CLAUDE.md and docs/ARCHITECTURE.md. Day 4.

Task:
1. analyzer app/llm/client.py: Gemini via google-genai SDK, model from LLM_MODEL env, JSON response mode with response schema, retries (3, exponential) on 429/5xx, timeout 60s. Count input/output tokens -> return them.
2. app/llm/review.py: build the prompt = PR title/body + diff hunks with line numbers + static-tool findings. System prompt: act as a senior reviewer, report only real bugs on changed lines, no style nits, output the finding schema. Put prompts in app/llm/prompts/*.md files, not inline strings.
   Validate with Pydantic, drop invalid items, drop confidence < 0.6, dedupe vs static findings by fingerprint/line overlap.
   If diff is huge, split per file and cap total tokens (config MAX_DIFF_TOKENS).
3. Worker app/github/comments.js:
   - one PR review with inline comments (max 15, sorted by severity), format: severity emoji + title + explanation + suggestion
   - summary comment with a hidden marker <!-- faultline-summary -->; find & UPDATE it on new pushes instead of creating a new one
   - store summaryCommentId and llmTokens + estimated cost on Analysis
4. Handle "line not in diff" errors from GitHub gracefully (fall back to listing that issue in the summary).

Tests: response validation (valid, malformed JSON, wrong lines), comment formatter snapshot test. Mock Gemini.
```
**Done when:** ✅ New PR → inline comments + one summary comment ✅ Push again → summary updated, not duplicated.

---

## Day 5 — Dashboard UI
**Goal:** A dashboard that looks like a real product (recruiters will see this first).

**Prompt:**
```
Read CLAUDE.md. Day 5 — frontend only (apps/web) plus any missing API endpoints.

Build a clean, dark-themed dashboard (Tailwind, no UI library except lucide-react icons):
1. Layout: sidebar (Overview, Repositories, Settings), top bar with user avatar + logout.
2. Overview page: stat cards (repos, PRs analyzed, issues found by severity, avg risk) + Recharts line chart of risk over time + recent analyses table. Add GET /api/stats/overview.
3. Repositories page: cards with repo name, private/public badge, last analysis time, avg risk color chip, "Connect repository" CTA, empty state.
4. Repo detail: PR analyses table (PR #, title, author, risk, issues count, status, time), pagination.
5. Analysis detail: header (PR link, risk score gauge placeholder, duration, tokens/cost), issues grouped by file, each with severity badge, source tag (gitleaks/eslint/semgrep/llm), explanation, suggestion; "Re-run" button (POST /api/analyses/:id/rerun).
6. Landing page: hero with tagline "Find the faultlines before they break", how-it-works 3 steps, CTA "Install on GitHub" + "View demo".
7. Loading skeletons, error states, responsive.

Keep components small in src/components, data hooks in src/hooks using TanStack Query.
```
**Done when:** ✅ Every page works with real data ✅ Looks good on laptop + mobile.

---

## Day 6 — RAG: indexing + context retrieval
**Goal:** LLM sees related code, not just the diff → fewer false positives, smarter bugs.

**Prompt:**
```
Read CLAUDE.md and docs/ARCHITECTURE.md. Day 6.

Task (analyzer):
1. app/rag/chunker.py: tree-sitter (javascript + typescript grammars) to extract functions, methods, classes, plus top-level module chunk; skip node_modules, dist, build, minified files, files > 200KB. Each chunk: file, symbol, kind, line range, content (cap ~1500 tokens; split large ones).
2. app/rag/embed.py: batch embeddings via Gemini (EMBEDDING_MODEL), batches of 100, retry on 429.
3. app/rag/store.py: write CodeChunk docs to Mongo (motor), delete old chunks for repo on reindex. $vectorSearch query with filter repoId, top_k=8.
   Write docs/atlas-vector-index.json with the index definition and tell me how to create it in Atlas UI.
4. POST /v1/index. Worker: 'index-repo' queue — triggered on installation/repo added, and from analysis if Repo.indexedSha is null.
5. app/rag/context.py: for each changed function -> (a) vector search with its code, (b) find callers by searching chunks that contain the symbol name. Merge, dedupe, cap at CONTEXT_TOKEN_BUDGET. Add to review prompt under "Related code".
6. Metric faultline_stage_duration_seconds{stage="rag"}.

Tests: chunker on fixture JS/TS files (assert symbols + line ranges), context budget trimming.
```
**Done when:** ✅ Playground repo indexed (chunks visible in Atlas) ✅ PR that breaks a function's contract → LLM mentions the affected caller.

---

## Day 7 — Bug Risk Score + Check Run
**Goal:** "Predict before it fails" — the core USP number.

**Prompt:**
```
Read CLAUDE.md and docs/ARCHITECTURE.md section 8. Day 7.

Task:
1. analyzer app/risk/history.py using git log on the clone (fetch enough history: --shallow-since=12 months):
   - hotspot: per changed file, count commits in last 12 months whose message matches (?i)\b(fix|bug|hotfix|patch|issue)\b
   - churn: per changed file, lines added+deleted in last 90 days (git log --numstat)
   - test gap: classify files as test (*.test.*, *.spec.*, __tests__/, test/) vs source
2. app/risk/score.py: exact weighted formula from ARCHITECTURE section 8, returns score + breakdown + top 3 human-readable reasons
   (e.g. "src/payment.js had 7 bug-fix commits in the last year").
3. Include risk in AnalyzeResponse; worker saves riskScore + riskBreakdown.
4. Worker: GitHub Check Run "Faultline Risk" — success <40, neutral 40–69, failure >=70; output summary with breakdown table + reasons. Add risk + reasons to the summary comment.
5. Web: risk gauge (0–100, green/yellow/red) on analysis page with factor breakdown bars and reasons; risk chip on PR rows.
6. Metric faultline_risk_score histogram.

Tests: score.py table-driven tests for edge cases (no history, only tests changed, huge diff).
```
**Done when:** ✅ PR touching a frequently-fixed file shows high risk + check status on GitHub.

---

## Day 8 — Verified auto-fix (sandbox) ⚠️ riskiest day
**Goal:** Bot opens a fix PR only when tests pass.

**Prompt:**
```
Read CLAUDE.md and docs/ARCHITECTURE.md section 3. Day 8.

Task:
1. analyzer POST /v1/fix: for up to 3 high/critical issues, send the file content + issue + related context to the LLM,
   ask for a minimal unified diff only. Validate it is a well-formed diff touching only that file.
2. worker apps/worker/src/sandbox/runner.js using dockerode:
   - step A (network on): container from SANDBOX_IMAGE clones repo at headSha into a named volume, git apply --check then git apply, npm ci --ignore-scripts (timeout 120s)
   - step B (network NONE): npm test in a fresh container on the same volume; Memory 512MB, NanoCpus 1e9, PidsLimit 256, non-root user, CapDrop ALL, timeout SANDBOX_TIMEOUT_SEC; capture exit code + last 100 log lines
   - always remove containers + volume (finally)
   - if repo has no "test" script -> status 'failed' with reason 'no tests'
3. If tests pass: create branch faultline/fix-<pr>-<shortid> via GitHub git data API (blob -> tree -> commit -> ref), open PR to the PR's head branch with title "fix: <issue title> (verified by Faultline)" and body containing issue + test log tail.
4. Save Fix docs; update summary comment with "Verified fix: #N" or "Fix attempted, tests failed".
5. Webhook: pull_request closed for faultline/* branches -> Fix status merged/closed (F3.5). Metric faultline_fixes_total{result}.
6. docs/DECISIONS.md: add the docker.sock risk and mitigations.

Tests: runner with mocked dockerode (timeout path, failure path, cleanup always runs).
```
**Fallback if stuck by evening:** skip the sandbox, post the patch as a "Suggested fix" in the summary comment, move on. Come back after Day 10.

**Done when:** ✅ PR with an obvious bug → a second PR from the bot appears with green tests.

---

## Day 9 — Monitoring, CI/CD, deployment
**Goal:** Live on the internet with dashboards.

**Prompt (step 1 — monitoring):**
```
Read CLAUDE.md and docs/ARCHITECTURE.md section 9. Day 9 step 1.
1. prom-client metrics in api + worker exactly as in the metrics table; queue depth gauge updated every 15s from BullMQ counts.
   prometheus-fastapi-instrumentator + custom metrics in analyzer.
2. Add prometheus, grafana, redis-exporter to docker-compose.yml. infra/prometheus/prometheus.yml scrape configs; alerts.yml with QueueBacklog (>50 for 5m) and LLMErrorRate (>10% for 5m).
3. Provision Grafana datasource + one dashboard JSON (infra/grafana/provisioning/dashboards/faultline.json) with panels: webhooks/min, job duration p50/p95, queue depth, stage duration breakdown, LLM tokens & cost, fix success rate, risk score distribution, error rate.
```
**Prompt (step 2 — CI/CD + deploy):**
```
Day 9 step 2.
1. .github/workflows/ci.yml on PR + push: matrix jobs — JS lint+test, Python ruff+pytest, docker build check.
2. .github/workflows/deploy.yml on push to main: build & push api/worker/analyzer images to GHCR (tags: sha + latest);
   SSH to VM (secrets VM_HOST, VM_USER, VM_SSH_KEY) -> docker compose -f docker-compose.prod.yml pull && up -d;
   deploy apps/web to Cloudflare Pages with cloudflare/wrangler-action (secrets CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID).
3. docker-compose.prod.yml: images from GHCR, restart unless-stopped, healthchecks, resource limits, cloudflared service using a tunnel token (TUNNEL_TOKEN), no public ports except via tunnel.
4. docs/DEPLOYMENT.md: step-by-step VM setup (Docker install, .env, tunnel creation in Cloudflare Zero Trust, DNS for api. and grafana.), and what to change in the GitHub App settings for production URLs.
```
**Done when:** ✅ Push to main → auto deploy ✅ Production PR gets analyzed ✅ Grafana shows live data.

---

## Day 10 — Proof, demo, README
**Goal:** Turn the project into a resume weapon.

**Prompt:**
```
Read CLAUDE.md and docs/PRD.md Phase 4. Day 10.
1. eval/historical_eval.py: for a given public JS repo, find bug-fix commits (message regex), take the commit BEFORE each fix,
   run the analyzer on the diff that introduced the buggy lines (git blame on lines changed by the fix), check if any finding overlaps the fixed lines.
   Output eval/results/<repo>.json + a markdown table: commits evaluated, bugs flagged, precision proxy, avg time.
2. eval/k6/webhooks.js: 100 VUs sending signed fake pull_request webhooks for 1 minute; report p95 response time + jobs processed.
3. Demo mode (F4.6): seed script creating a demo repo with 5 analyses (realistic issues, risk scores, one verified fix); /demo route in web using /api/demo endpoints, banner "Demo data".
4. README.md: badges (CI), one-line pitch, demo GIF placeholder, architecture diagram (mermaid), features, tech stack, how it works (flow), risk score formula, eval + load test results table, Grafana screenshot placeholder, local setup, design decisions link, roadmap.
```
Then manually: record a 2-min demo video (open PR → comments → risk check → fix PR → Grafana), add GIF + screenshots, pin the repo on GitHub, put the live link on resume.

---

## Resume bullets (fill real numbers after Day 10)
- Built **Faultline**, a GitHub App that predicts bugs before merge using RAG over AST-chunked codebases + LLM review, flagging **X%** of historical bugs ahead of their fix commits.
- Designed an event-driven pipeline (Express webhooks → BullMQ/Redis → FastAPI analyzer) handling **N** concurrent webhooks at **p95 Y ms**; idempotent jobs and DLQ.
- Generated auto-fixes **verified in network-isolated Docker sandboxes**; **Z%** passed the repo's own test suite.
- Shipped with Docker, GitHub Actions CI/CD, Cloudflare Pages + Tunnel, and Prometheus/Grafana monitoring of latency, queue depth and LLM cost.

---

## Progress Log
| Day | Status | Notes |
|---|---|---|
| 0 | ⬜ | Manual setup (Atlas, Gemini key, GitHub App, playground repo) — owner action |
| 1 | 🟡 | Monorepo, service skeletons, compose, GitHub OAuth merged (PRs #6, #7, #8). Pending: manual login test with real GitHub App + Atlas credentials. |
| 2 | 🟡 | App client, install flow, repos REST (#13); HMAC webhooks + idempotent analysis queue, placeholder worker, dashboard repos/analyses pages (merged to main via #17). Pending: end-to-end test with real GitHub App + tunnel. |
| 3 | 🟡 | Analyzer /v1/analyze (clone, diff, gitleaks + ESLint + Semgrep on changed lines), worker saves Issues + counts (merged to main via #17). Pending: docker build + PR with hardcoded key end-to-end. |
| 4 | 🟡 | Gemini review (JSON schema, retries, token budget, secret redaction) + inline review (max 15) + single updated summary comment (merged to main via #17). Pending: real Gemini key + PR end-to-end. |
| 5 | 🟡 | Dark dashboard: sidebar layout, Overview (stat cards, risk chart, recent), Repositories cards, repo detail with pagination, analysis detail (issues by file, re-run), landing, loading/error/empty states, responsive; `GET /stats/overview` + `POST /analyses/:id/rerun` (#17, merged; chart test timeout fix in #16). Pending: check with real data; `/demo` is a placeholder until F4.6. |
| 6 | 🟡 | RAG: tree-sitter JS/TS chunker, Gemini embeddings (batches of 100, retries), `codechunks` in Atlas with `$vectorSearch` (docs/atlas-vector-index.json), secret redaction before indexing (fail closed), `POST /v1/index`, `index-repo` jobs on install/repos added/first analysis, callers + similar code under "Related code" in the review prompt within `CONTEXT_TOKEN_BUDGET`, `stage="rag"` metric (feat/rag-indexing, PR #18; security pass: deps upgraded, Redis rate limits + password, analyzer build retries). Pending: create the Atlas vector index, index the playground repo, PR that breaks a caller's contract end-to-end. |
| 7 | 🟡 | Bug Risk Score: git history from the PR's base commit (bug-fix commits in 12 months, 90-day churn via `--numstat`), test-gap, issue severity and size per ARCHITECTURE §8, top 3 reasons; worker stores it, adds it to the summary comment and publishes the `Faultline Risk` check (success < 40, neutral < 70, failure ≥ 70, `RISK_WARN_AT`/`RISK_FAIL_AT`); analysis page shows reasons + factor bars; `faultline_risk_score` histogram (feat/risk-score). Pending: grant the app **Checks: write**, then a PR touching a frequently-fixed file end-to-end. |
| 8 | 🟡 | Verified auto-fix: analyzer `/v1/fix` (secret-redacted file → LLM JSON diff → strict one-file validation → `git apply --check`); worker Docker sandbox via a socket proxy (prep → install with `--ignore-scripts` → `npm test` with no network, 512 MB, 1 CPU, non-root, read-only root, timeout; always cleaned up); fix PR via the git data API only when tests pass; Fix docs, summary "Auto-fix" section, merged/closed tracking, `faultline_fixes_total`. Rate limits: daily fix budgets per repo/installation, BullMQ limiter, webhook invalid-signature limit. Skips forks, secrets and `faultline/*` PRs (feat/autofix). Pending: grant the app **Contents: write** + **Pull requests: write**, set `SANDBOX_IMAGE=node:20-bookworm`, then a PR with an obvious bug end-to-end. |
| 9 | 🟡 | Monitoring: prom-client metrics in api + worker on an internal `METRICS_PORT` (HTTP duration by route pattern, webhooks by event/outcome, jobs, job duration, queue depth every 15 s, LLM cost), analyzer `/metrics` via prometheus-fastapi-instrumentator + LLM request counter; Prometheus, Grafana and redis-exporter in compose; alerts QueueBacklog, LLMErrorRate, ServiceDown, JobFailures; provisioned "Faultline overview" dashboard. CI (`ci.yml`: JS lint/format/test/build/audit, Python ruff/pytest, Docker builds) and deploy (`deploy.yml`: CI → GHCR sha + latest → SSH `compose pull && up --wait` → Cloudflare Pages); `docker-compose.prod.yml` with no published ports, healthchecks, limits and cloudflared; `docs/DEPLOYMENT.md` (feat/observability-deploy). Pending: create the VM, tunnel, Pages project and repo secrets (docs/DEPLOYMENT.md), push to main, analyze a production PR. |
| 10 | 🟡 | Historical eval (`eval/historical_eval.py`: fix commits → `git blame` → introducing commit → analyzer pipeline on a local clone → overlap with the fixed lines; static-only runs on expressjs/express 2/25 and axios/axios 0/25 flagged, results in `eval/results/`); k6 load test (`eval/k6/webhooks.js`: 100 VUs × 1 min, 22,359 requests, 372 req/s, p95 351 ms, 0 errors, duplicates created 0 analyses) + monitoring report (`eval/results/monitoring-report.md`); demo mode (`Repo.demo`, `npm run seed:demo`, public `/api/demo` + `/demo` pages with a "Demo data" banner, fix card on analysis pages); README (feat/demo-eval-readme). Pending: eval with the LLM on, demo GIF, Grafana screenshot, pin the repo, live link. |
