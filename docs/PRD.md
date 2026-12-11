# PRD — Faultline

## 1. Problem
Bugs and leaked secrets reach production because code review is slow and humans miss things. Existing AI reviewers comment on everything (noisy) and suggest fixes nobody has verified.

## 2. Solution
A GitHub App that, on every PR:
- flags **secrets** and **static-analysis** issues,
- finds **likely bugs** using RAG over the codebase + an LLM,
- predicts **where failures are likely** via a Bug Risk Score built from git history,
- opens a **verified fix PR** — only if the repo's own tests pass in a sandbox.

## 3. Users
- **Developer** — installs the app on their repos, gets PR feedback.
- **Visitor/Recruiter** — explores a public demo without logging in.

## 4. Scope for the 10-day build
Supported languages: **JavaScript/TypeScript repos only** (Node test runner via `npm test`).

### Phase 1 — MVP
| ID | Feature | Acceptance criteria |
|---|---|---|
| F1.1 | GitHub login (OAuth via GitHub App user auth) | User logs in, JWT in httpOnly cookie, `/api/me` returns profile |
| F1.2 | Install GitHub App, choose repos | After install redirect, repos appear in dashboard |
| F1.3 | Repos list | Shows repo name, last analysis, avg risk |
| F1.4 | Webhook receiver | HMAC verified; handles `installation`, `installation_repositories`, `pull_request` (opened, synchronize, reopened) |
| F1.5 | Queueing | Webhook responds < 200 ms; job enqueued in BullMQ |
| F1.6 | Retries + DLQ | 3 attempts, exponential backoff; failed jobs visible in dashboard |
| F1.7 | Diff-only analysis | Only changed files/hunks analyzed |
| F1.8 | Secret detection | Gitleaks on changed files; secrets get severity `critical` |
| F1.9 | Static analysis | ESLint (recommended config if repo has none) + Semgrep `p/javascript` + `p/secrets` |
| F1.10 | LLM review | Structured JSON findings: file, line, severity, category, title, explanation, suggestion |
| F1.11 | Inline PR comments | One review with inline comments, max 15, sorted by severity |
| F1.12 | PR summary comment | Counts per severity, risk score, link to dashboard; updated (not duplicated) on new pushes |
| F1.13 | Analysis history UI | PR list per repo + detail page with all issues |
| F1.14 | Docker Compose | `docker compose up` runs entire stack |
| F1.15 | CI | Lint + test + build on every PR |
| F1.16 | Deploy | Web on Cloudflare Pages, backend on VM via Cloudflare Tunnel |

### Phase 2 — Intelligence
| ID | Feature | Acceptance criteria |
|---|---|---|
| F2.1 | Repo indexing (AST chunks) | Functions/classes chunked with tree-sitter, embedded, stored with file path + line range |
| F2.2 | Vector search | Atlas Vector Search index on `codechunks.embedding` |
| F2.3 | Context retrieval | For each changed function: top-k related chunks + direct callers added to LLM prompt |
| F2.5 | Hotspots | Count of commits touching a file whose message matches `fix|bug|hotfix|patch` (last 12 months) |
| F2.6 | Churn | Lines added+deleted per file over last 90 days |
| F2.7 | Test gap | Source files changed without any test file changed |
| F2.8 | Risk score | 0–100 with per-factor breakdown stored and shown |
| F2.9 | Check Run | `Faultline Risk` check: success < 40, neutral 40–69, failure ≥ 70 (configurable) |
| F2.10 | Metrics | All services expose `/metrics` |
| F2.11 | Grafana dashboard | Provisioned JSON committed |
| F2.12 | Alerts | Queue backlog > 50, LLM error rate > 10% |

### Phase 3 — Verified Auto-Fix
| ID | Feature | Acceptance criteria |
|---|---|---|
| F3.1 | Fix generation | LLM returns unified diff for `high`/`critical` issues (max 3 per PR) |
| F3.2 | Sandbox verification | Clone → apply patch → `npm ci` (network on) → `npm test` (network off), 512 MB, 1 CPU, 180 s timeout |
| F3.3 | Fix PR | Tests pass → branch `faultline/fix-<pr>-<short-id>` → PR to the source branch |
| F3.4 | Link in comment | Summary comment shows "Verified fix: #N" |
| F3.5 | Feedback | Track fix PR merged/closed via webhook → fix success rate |

### Phase 4 — Proof & Polish
| ID | Feature | Acceptance criteria |
|---|---|---|
| F4.1 | Historical eval | Script replays bug-fix commits of 2–3 OSS repos, reports % of bugs flagged before fix |
| F4.2 | Load test | k6 script: 100 concurrent webhooks, results in README |
| F4.4 | Cost dashboard | Tokens + estimated cost per repo |
| F4.5 | README | Architecture diagram, demo GIF, Grafana screenshot, eval numbers, design decisions |
| F4.6 | Demo mode | `/demo` shows a seeded sample repo with analyses, no login |

### Out of scope (post-10-days backlog)
Python repo support, Slack/Discord alerts, LLM provider fallback, semantic cache, repo chat, per-user rate limiting, incremental re-indexing, `.faultline.yml` config.

## 5. Success metrics (to put on resume)
- % of historical bugs flagged before their fix commit (eval)
- % of generated fixes that pass tests
- Median PR analysis time
- Webhook throughput under load (k6)
