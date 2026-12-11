# CLAUDE.md — Faultline

> Read this file fully at the start of every session. Also read `docs/ARCHITECTURE.md` before touching any service, and `docs/IMPLEMENTATION_PLAN.md` to know which day we are on.

## What this project is
Faultline is a GitHub App that analyzes every pull request **before it is merged**:
1. Detects leaked secrets (.env, API keys) and static-analysis issues.
2. Uses RAG over the repository + an LLM to find likely bugs in the changed code.
3. Computes a **Bug Risk Score (0–100)** from git history (hotspots, churn, test gaps).
4. Generates fixes, **verifies them by running the repo's tests in an isolated Docker sandbox**, and opens a fix PR only when tests pass.

Tagline: *"Find the faultlines before they break."*

## Tech stack (do not introduce new frameworks without asking)
| Area | Choice |
|---|---|
| Frontend | React 18 + Vite + Tailwind CSS + React Router + TanStack Query + Recharts — **JavaScript (ESM), no TypeScript** |
| API | Node 20 + Express + Mongoose + Octokit (`@octokit/app`, `@octokit/rest`) + `prom-client` + `pino` |
| Worker | Node 20 + BullMQ + `dockerode` (sandbox) |
| Analyzer (AI) | Python 3.11 + FastAPI + Pydantic v2 + `google-genai` SDK + tree-sitter + Semgrep + Gitleaks + ESLint |
| Data | MongoDB Atlas (M0) incl. Atlas Vector Search; Redis 7 |
| Monitoring | Prometheus + Grafana (provisioned dashboards in `infra/grafana`) |
| Infra | Docker + Docker Compose, GitHub Actions, GHCR, Cloudflare Pages (web), VM + Cloudflare Tunnel (backend) |

## Repository layout
```
faultline/
├── apps/
│   ├── web/            # React dashboard (Vite)
│   ├── api/            # Express: auth, GitHub webhooks, REST API, enqueue jobs
│   └── worker/         # BullMQ consumers: analysis, index, autofix, sandbox
├── services/
│   └── analyzer/       # FastAPI: static analysis, RAG, LLM, risk score, fix gen
├── packages/
│   └── shared/         # Shared JS: queue names, job schemas (zod), github client factory
├── infra/
│   ├── prometheus/prometheus.yml
│   ├── grafana/provisioning/{datasources,dashboards}/
│   └── cloudflared/config.yml
├── docs/               # PRD, ARCHITECTURE, IMPLEMENTATION_PLAN, DECISIONS
├── eval/               # Historical evaluation scripts + results
├── docker-compose.yml          # local dev
├── docker-compose.prod.yml     # production on VM
└── .github/workflows/
```
npm workspaces at root (`apps/*`, `packages/*`). Python service has its own `pyproject.toml`.

## Commands
```bash
npm install                       # root, installs all JS workspaces
docker compose up --build         # everything locally
npm run dev -w apps/web           # web only
npm run dev -w apps/api           # api only (nodemon)
npm run dev -w apps/worker
cd services/analyzer && uvicorn app.main:app --reload --port 8000
npm test --workspaces             # JS tests (Vitest)
cd services/analyzer && pytest    # Python tests
npm run lint --workspaces && ruff check services/analyzer
```

## Coding conventions
- **JS:** ESM (`import`), async/await only, no callbacks. Validate all external input with `zod`. Errors go through a central Express error handler — never `res.status(500)` ad hoc.
- **Python:** type hints everywhere, Pydantic models for every request/response, `ruff` formatting. Long work in `async` functions; subprocess calls (semgrep, gitleaks, eslint, git) via `asyncio.create_subprocess_exec` with timeouts.
- **Logging:** structured JSON (`pino` / `structlog`). Always log `analysisId`, `repo`, `prNumber` when available. Never log tokens, secrets, or full source code.
- **Config:** only through env vars, loaded/validated in one `config.js` / `config.py`. Every new env var must be added to `.env.example`.
- **Metrics:** every new pipeline stage gets a Prometheus histogram (duration) and counter (success/failure). Names prefixed `faultline_`.
- **Tests:** each new module gets at least one unit test. Mock GitHub and LLM calls — tests must run offline.
- **Commits:** Conventional Commits (`feat(api): ...`, `fix(analyzer): ...`). One logical change per commit.

## Hard rules for Claude Code
1. **Stay in scope.** Only implement the task for the current day/step. Do not refactor unrelated files.
2. **Never commit secrets.** `.env` is git-ignored; use `.env.example` with placeholders. The GitHub App private key is read from a file path or base64 env var.
3. **Security:** verify GitHub webhook HMAC (`X-Hub-Signature-256`) with constant-time compare before parsing. Sandbox containers run with `NetworkMode: none` during test execution, memory/CPU limits, and a timeout.
4. **LLM output is untrusted.** Always request JSON with a schema, validate with Pydantic, discard invalid items. Never execute LLM output except inside the sandbox.
5. **Idempotency:** jobs are keyed by `repoId:prNumber:headSha` — re-delivered webhooks must not create duplicate analyses or duplicate PR comments.
6. If a requirement is unclear, ask before writing code. If you change an API contract, update `docs/ARCHITECTURE.md` in the same commit.
7. After finishing a task: run lint + tests, then summarize what changed and what to verify manually.
