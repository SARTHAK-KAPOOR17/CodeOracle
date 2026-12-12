# Faultline

[![CI](https://github.com/SARTHAK-KAPOOR17/CodeOracle/actions/workflows/ci.yml/badge.svg)](https://github.com/SARTHAK-KAPOOR17/CodeOracle/actions/workflows/ci.yml)
[![Deploy](https://github.com/SARTHAK-KAPOOR17/CodeOracle/actions/workflows/deploy.yml/badge.svg)](https://github.com/SARTHAK-KAPOOR17/CodeOracle/actions/workflows/deploy.yml)

> *Find the faultlines before they break.*

**Faultline is a GitHub App that reviews every pull request before it is merged:** it catches
leaked secrets and static-analysis issues, asks an LLM to find bugs with context retrieved from
the rest of the repository, scores the change's risk from git history, and opens fix pull
requests only after the repository's own tests pass on the fix in an isolated Docker sandbox.

<!-- TODO(owner): record a 2-minute demo (open PR → review comments → risk check → fix PR →
Grafana) and embed it here as docs/media/demo.gif. -->
> 🎬 *Demo GIF coming soon.*

**Try it without an account:** the `/demo` page shows a sample repository with five analyzed
pull requests and one verified fix (seed it with `npm run seed:demo -w apps/api`).

## Features

| | |
|---|---|
| 🔑 **Secrets & static analysis** | Gitleaks, ESLint and Semgrep (with Faultline's own security rules) on the lines the PR changed only |
| 🧠 **LLM review with RAG** | tree-sitter chunks of the repo in MongoDB Atlas Vector Search; callers and similar code go into the Gemini prompt; JSON-schema output validated with Pydantic, invalid items dropped |
| 📈 **Bug Risk Score (0–100)** | hotspots, churn and test gaps from git history plus issue severity; published as a `Faultline Risk` check run |
| 🛠 **Verified auto-fix** | the LLM proposes a one-file patch; the worker runs the repo's tests on it in a network-less, read-only, non-root container and opens a fix PR only if they pass |
| 💬 **One review per commit** | inline comments (max 15) and one summary comment that is updated, never duplicated |
| 🔐 **Accounts** | GitHub or email sign-in, authenticator-app 2FA required for everyone, recovery codes |
| ⚖️ **Privacy & legal** | Privacy Policy, Terms, cookie and AI disclosures; recorded terms acceptance; self-service data download and account deletion; automatic retention limits; AI only on a no-training API tier; license checks in CI ([docs/LEGAL.md](docs/LEGAL.md)) |
| 🎨 **Dashboard** | Light theme by default with dark and system modes, WCAG AA contrast in both, full keyboard navigation |
| 📊 **Observability** | Prometheus metrics for every stage, 4 alert rules, a provisioned Grafana dashboard |
| 🚀 **CI/CD** | GitHub Actions: lint, tests, Docker builds; push to `main` deploys images from GHCR to a VM behind a Cloudflare Tunnel and the dashboard to Cloudflare Pages |

## Architecture

```mermaid
flowchart LR
  GH[GitHub] -- "HMAC-signed webhooks" --> API
  WEB["React dashboard<br/>(Cloudflare Pages)"] -- REST --> API
  subgraph VM["VM (no public ports, Cloudflare Tunnel)"]
    API["api<br/>Express"] -- enqueue --> R[("Redis<br/>BullMQ")]
    R --> W["worker<br/>Node + BullMQ"]
    W -- HTTP --> AN["analyzer<br/>FastAPI"]
    W -- "filtered Docker API" --> SP["docker-socket-proxy"] --> SB["sandbox containers<br/>(no network)"]
    P[Prometheus] -. scrapes .-> API & W & AN
    P --> G[Grafana]
  end
  API & W & AN --> M[("MongoDB Atlas<br/>+ Vector Search")]
  AN -- "LLM + embeddings" --> GEM[Gemini]
  W -- "comments, checks, fix PRs" --> GH
```

**How a pull request flows through it**

1. GitHub sends `pull_request.opened`; the **api** verifies the HMAC signature (constant-time),
   upserts the analysis keyed by `repo:PR:headSha` (re-deliveries do nothing) and queues a job.
2. The **worker** gets a short-lived installation token and calls the **analyzer**.
3. The analyzer fetches base and head, runs Gitleaks, ESLint and Semgrep on the changed lines,
   retrieves related code from the vector index, asks Gemini for a JSON review, and computes the
   risk score from git history.
4. The worker saves issues, posts inline comments, the summary comment and the risk check.
5. For critical/high bugs it asks the analyzer for a patch, verifies it in the sandbox with the
   repo's own `npm test`, and opens a fix PR only when the tests pass.

Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Risk score

`score = round(Σ weight · signal)`, each signal normalized to 0–1:

| Factor | Weight | Signal |
|---|---|---|
| Hotspot | 30 | bug-fix commits in the last year on the changed files (max over files, capped at 10) |
| Churn | 20 | lines changed in those files in the last 90 days (avg, capped at 500) |
| Test gap | 20 | 1 if source changed with no test change, 0.5 if partial |
| Issue severity | 20 | min(1, (4·critical + 2·high + medium) / 10) |
| Size | 10 | min(1, lines changed / 400) |

The check run is `success` below 40, `neutral` below 70 and `failure` from 70 (configurable).
The dashboard shows the breakdown and the top three reasons.

## Results

### Historical evaluation

[`eval/historical_eval.py`](eval/historical_eval.py) replays real bug fixes: for each bug-fix
commit it uses `git blame` to find the commit that introduced the fixed lines, runs the analyzer
on that commit as if it were a pull request, and checks whether a finding overlapped the buggy
lines. Full per-commit tables are in [`eval/results/`](eval/results).

| Repository | Analyzer mode | Commits evaluated | Bugs flagged before the fix | Precision proxy | Avg analysis time |
|---|---|---|---|---|---|
| expressjs/express | static tools only | 25 | 2 (8%) | 1% (2/144) | 5.8 s |
| axios/axios | static tools only | 25 | 0 (0%) | 0% (0/596) | 8.5 s |
| **Total** | static tools only | **50** | **2 (4%)** | 0.3% (2/740) | 7.1 s |

These runs used **static tools only** (no Gemini key), and the honest result is that static
analysis alone catches very few real bugs: Gitleaks, ESLint and Semgrep find security and lint
problems, while the bugs these projects later fixed were almost all logic errors. That gap is
what the RAG + LLM review is for. Re-run with `GEMINI_API_KEY` and `GEMINI_PAID_TIER=true` set to
measure the full pipeline. (These runs predate Faultline's own Semgrep rules and used the Semgrep
Registry packs, run locally for evaluation.) The blame heuristic is a
proxy: a fix can touch lines that were fine, and "precision proxy" counts only findings on the
buggy lines, so other findings are not necessarily wrong.

### Load test

[`eval/k6/webhooks.js`](eval/k6/webhooks.js): 100 virtual users sending HMAC-signed
`pull_request` webhooks for 1 minute; every 5th request re-sends a previous delivery.

| Requests | Throughput | p50 | p95 | p99 | Errors | Duplicate deliveries → new analyses |
|---|---|---|---|---|---|---|
| 22,359 | 372 req/s | 256 ms | 351 ms | 484 ms | 0% | 4,442 → **0** |

Every unique delivery created exactly one analysis and one queued job (17,916 / 17,916; a
second identical run gave 22,247 requests and p95 354 ms). Measured on a laptop (Docker Desktop
on Windows, one api container, Redis and MongoDB in containers). The worker drains the queue at
its own pace; the backlog is visible on the Grafana dashboard and fires the `QueueBacklog` alert.
Raw numbers: [`eval/results/k6-webhooks.json`](eval/results/k6-webhooks.json).

### Monitoring

<!-- TODO(owner): screenshot of the Grafana "Faultline overview" dashboard as docs/media/grafana.png -->
> 📸 *Grafana screenshot coming soon.* The provisioned **Faultline overview** dashboard has 13
> panels: services up, webhooks/min, queue depth, job duration p50/p95, analyzer stage p95, LLM
> tokens, requests, errors and cost, fix success rate, fixes by result, risk score distribution,
> jobs finished/min and API error rate. Alerts: `QueueBacklog`, `LLMErrorRate`, `ServiceDown`,
> `JobFailures` ([infra/prometheus/alerts.yml](infra/prometheus/alerts.yml)).

## Tech stack

| Area | Choice |
|---|---|
| Web | React 18, Vite, Tailwind CSS, React Router, TanStack Query, Recharts |
| API | Node 20, Express 5, Mongoose, Octokit, zod, pino, prom-client |
| Worker | BullMQ, dockerode (sandbox through a filtered socket proxy) |
| Analyzer | Python 3.11, FastAPI, Pydantic v2, google-genai, tree-sitter, Semgrep, Gitleaks, ESLint |
| Data | MongoDB Atlas with Vector Search, Redis 7 |
| Ops | Docker Compose, GitHub Actions, GHCR, Cloudflare Pages + Tunnel, Prometheus, Grafana |

## Run it locally

Prerequisites: Docker, Node 20+, Python 3.11+, a MongoDB Atlas cluster, a GitHub App and a
Gemini API key (see [docs/PRD.md](docs/PRD.md) Day 0).

```bash
cp .env.example .env      # fill in MONGODB_URI, secrets (openssl rand -hex 32), GitHub App values
npm install
docker compose up --build
npm run seed:demo -w apps/api   # optional: sample data for /demo
```

| Service | URL |
|---|---|
| Dashboard | http://localhost:5173 (demo: http://localhost:5173/demo) |
| API | http://localhost:4000/api/health |
| Grafana | http://localhost:3000 (admin / `GRAFANA_ADMIN_PASSWORD`) |
| Prometheus | http://localhost:9090 |

Tests and lint (all offline; GitHub, Gemini and Docker are faked):

```bash
npm run lint && npm run format:check && npm test
cd services/analyzer && pip install -e ".[dev]" && ruff check . && pytest
pytest ../../eval/tests
```

Evaluation and load test:

```bash
docker run --rm -v "$PWD/eval:/eval" faultline-analyzer \
  python /eval/historical_eval.py --repo expressjs/express --max-fixes 25 --cache /tmp/eval-cache
k6 run -e BASE_URL=http://localhost:4000 -e WEBHOOK_SECRET=... eval/k6/webhooks.js   # test stacks only
```

Production deployment: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Legal

Before running a public instance, work through the operator checklist in
[docs/LEGAL.md](docs/LEGAL.md): fill in the operator's details in
`apps/web/src/legal/company.js`, use a paid Gemini API key (`GEMINI_PAID_TIER=true`), accept your
providers' data processing terms, and choose a license for this repository. Third-party licenses:
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Design decisions

Why things are the way they are (sandbox isolation, rate limits, 2FA, metrics that never leave
the private network, …): [docs/DECISIONS.md](docs/DECISIONS.md). Product requirements:
[docs/PRD.md](docs/PRD.md). Build log: [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md).

## Roadmap

- Run the historical eval with the LLM review on and publish those numbers
- Python repository support
- Slack / Discord alerts and Alertmanager notifications
- LLM provider fallback and a semantic cache for repeated reviews
- Incremental re-indexing on push
- Per-repository `.faultline.yml` configuration
- Email verification and password reset (needs an email provider)
