# Architecture — Faultline

## 1. System overview
```
                 ┌──────────────────────── GitHub ────────────────────────┐
                 │  OAuth   │  Webhooks (PR, installation)  │  REST API     │
                 └────┬─────┴──────────────┬────────────────┴──────▲───────┘
                      │                    │ HMAC-signed           │ comments, checks, PRs
                      ▼                    ▼                       │
 Cloudflare Pages ┌────────┐  REST   ┌──────────┐  enqueue  ┌──────────────┐
  React (web) ───►│  api   │◄───────►│ MongoDB  │◄──────────│   worker     │
                  │Express │         │  Atlas   │   save    │ Node+BullMQ  │
                  └───┬────┘         └──────────┘           └──┬───────┬───┘
                      │ enqueue           ▲ vectors            │HTTP   │ dockerode
                      ▼                   │                    ▼       ▼
                  ┌────────┐         ┌──────────┐        ┌──────────┐ ┌──────────────┐
                  │ Redis  │◄────────│ analyzer │◄───────│          │ │  sandbox     │
                  │(BullMQ)│         │ FastAPI  │        │          │ │  containers  │
                  └────────┘         └────┬─────┘        └──────────┘ └──────────────┘
                                          │ Gemini API (LLM + embeddings)
     Prometheus ── scrapes /metrics of api, worker, analyzer, redis-exporter ──► Grafana
```

**Responsibility split**
- **api (Express):** auth, webhooks, REST for web, enqueue jobs. Never does heavy work.
- **worker (Node):** orchestration — gets GitHub installation tokens, calls analyzer, saves results, posts comments/checks/PRs, runs sandbox.
- **analyzer (FastAPI):** compute + AI — clone, git history, static tools, chunking, embeddings, LLM, risk score, fix generation. Stateless except writing chunks to Mongo.

## 2. Main flow: PR analysis
1. GitHub → `POST /webhooks/github` (api). Verify HMAC → 401 if invalid.
2. `pull_request.opened|synchronize|reopened` → upsert `Analysis` (status `queued`) keyed by `repoId+prNumber+headSha` → enqueue `analysis` job with `jobId` = same key (dedupe) → respond 202.
3. Worker picks job → creates installation token → `POST analyzer /v1/analyze` with token, repo, base/head SHA.
4. Analyzer:
   a. Shallow-ish clone: `git clone --filter=blob:none` + fetch base/head.
   b. Compute diff (changed files + hunks).
   c. Run Gitleaks, ESLint, Semgrep on changed files (parallel, each with timeout).
   d. If repo not indexed or index stale → index (F2.1) first.
   e. Retrieve RAG context for changed functions.
   f. LLM review → validated findings.
   g. Compute risk score from git history + findings.
   h. Return `AnalyzeResponse`.
5. Worker saves issues + risk → posts PR review (inline comments) + upserts summary comment → creates Check Run → status `completed`.
6. If high/critical issues exist → enqueue `autofix` job.

## 3. Auto-fix flow
1. Worker `autofix` job → `POST analyzer /v1/fix` with issue(s) + token → returns unified diff per issue.
2. Worker sandbox:
   - Create temp volume, clone repo at head SHA (container with network).
   - `git apply --check` then `git apply`.
   - `npm ci --ignore-scripts` (network ON, 120 s).
   - `npm test` (network **OFF**, 512 MB, 1 CPU, 180 s, non-root user, read-only root FS except workdir).
3. Exit code 0 → push branch via GitHub API (create blobs/tree/commit/ref) → open PR → save `Fix` (status `verified`). Otherwise `Fix` status `failed` with log tail.

## 4. Data model (MongoDB, Mongoose)
```js
User         { githubId, login, avatarUrl, email, createdAt }
Installation { installationId, accountId, accountLogin, accountType, installerGithubId,
               userId, suspended, createdAt }   // userId set only after ownership is verified
Repo         { githubRepoId, fullName, installationId, defaultBranch, isPrivate,
               indexedAt, indexedSha, active, createdAt }
Analysis     { repoId, prNumber, prTitle, prAuthor, prUrl, headSha, baseSha, headRef,
               status: 'queued'|'running'|'completed'|'failed', error,
               riskScore, riskBreakdown: { hotspot, churn, testGap, staticSeverity, size },
               counts: { critical, high, medium, low },
               tools: [{ name, status, error }],
               analyzedAt, reviewId, reviewPostedAt,   // retry checkpoints (no 2nd LLM call / review)
               summaryCommentId, checkRunId,
               rerunCount,                              // manual re-runs; part of the re-run job id
               durationMs, llmTokens: { input, output }, costUsd,
               startedAt, completedAt }       // unique index: repoId+prNumber+headSha
Issue        { analysisId, repoId, source: 'gitleaks'|'eslint'|'semgrep'|'llm', ruleId,
               file, lineStart, lineEnd, severity, category, title,
               explanation, suggestion, confidence, fingerprint, postedInline }
               // category: bug|security|performance|error-handling|logic|secret|lint
               // unique index: analysisId+fingerprint (retries replace an analysis's issues)
Fix          { analysisId, issueIds, patch, status: 'pending'|'verified'|'failed'|'merged'|'closed',
               testLogTail, branch, prNumber, durationMs }
CodeChunk    { repoId, sha, file, symbol, kind: 'function'|'class'|'method'|'module',
               lineStart, lineEnd, content, embedding: [Number] }  // Atlas vector index
```
Models live in `packages/shared/src/models` and are shared by api and worker.

**Installation ownership.** `installation_id` in the install callback comes from the browser and is untrusted. It is linked to the logged-in user only if (a) the installation account is that user's GitHub account, or (b) the `installation.created` webhook recorded that user as the installer (`sender`). Otherwise linking happens when the webhook arrives or when the installer first logs in. An already-linked installation is never re-assigned.

Atlas Vector Search index on `codechunks`: field `embedding`, `numDimensions` = embedding model dims, `similarity: cosine`, filter field `repoId`.

## 5. Queue contracts (`packages/shared/queues.js`)
| Queue | Job data | Options |
|---|---|---|
| `analysis` | `{ analysisId, installationId, repoFullName, prNumber, baseSha, headSha }` | `jobId=repoId-pr-headSha`, attempts 3, backoff exp 5s, concurrency 3 |
| `index-repo` | `{ repoId, installationId, repoFullName, sha }` | `jobId=repoId-sha`, attempts 2, concurrency 1 |
| `autofix` | `{ analysisId, issueIds, installationId, repoFullName, prNumber, headSha, headRef }` | attempts 1, concurrency 1 |
Job ids use `-` separators because BullMQ rejects `:` in custom ids. Job data is validated with the zod schemas in `packages/shared`.
Failed jobs stay in BullMQ failed set (= DLQ); `GET /api/admin/failed-jobs` exposes them.

## 6. REST API (api, prefix `/api`)
| Method | Path | Purpose |
|---|---|---|
| GET | `/auth/github` | Redirect to GitHub OAuth |
| GET | `/auth/github/callback` | Exchange code, upsert user, set cookie, redirect to web |
| POST | `/auth/logout` | Clear cookie |
| GET | `/me` | Current user |
| GET | `/install/url` | GitHub App install URL |
| GET | `/install/callback` | Post-install redirect, link installation to user |
| GET | `/repos` | User's repos + last risk |
| GET | `/repos/:id/analyses?page=` | PR analyses |
| GET | `/analyses/:id` | Analysis + issues + fixes |
| POST | `/analyses/:id/rerun` | Re-enqueue a `completed`/`failed` analysis → 202 `{ analysis }`. Needs a JSON body (415 otherwise, CSRF guard); 409 if queued/running or repo inactive; 404 if not the user's. Clears `analyzedAt` so the analyzer + LLM run again; keeps `reviewPostedAt`/`reviewId` (same head SHA, so no second inline review) and `summaryCommentId` (the summary is updated in place). Job id `repoId-prNumber-headSha-rerun-N` |
| GET | `/stats/overview` | `{ repos, analyses, prsAnalyzed, completed, failed, avgRisk, issues{critical,high,medium,low,total}, llm{inputTokens,outputTokens,costUsd}, riskOverTime[{date,analyses,avgRisk}] (30 days, UTC), recent[] }` for the user's active repos. Fix success rate is added with auto-fix (Day 8) |
| GET | `/demo/*` | Read-only demo data (no auth) |
| POST | `/webhooks/github` | Webhook receiver (raw body!) |
| GET | `/health`, `/metrics` | Ops |

## 7. Analyzer API (FastAPI, prefix `/v1`)
```python
POST /v1/analyze  AnalyzeRequest  { repo_full_name, token, base_sha, head_sha, pr_title, pr_body }
                  AnalyzeResponse { findings: [Finding], risk: Risk | null, files_changed: int,
                                    llm_tokens: {input, output}, duration_ms,
                                    tools: [{ name: gitleaks|eslint|semgrep|llm,
                                              status: ok|failed|timeout|skipped,
                                              duration_ms, findings, error }] }
                  Errors: 401 bad internal token, 422 invalid request (input never echoed),
                          502 clone/fetch failed (worker retries). A failing tool does not
                          fail the request; it is reported in `tools`.
Finding           { source, rule_id, file, line_start, line_end, severity, category, title,
                    explanation, suggestion, confidence, fingerprint }
POST /v1/index    { repo_id, repo_full_name, token, sha } -> { chunks: int, duration_ms }
POST /v1/fix      { repo_full_name, token, head_sha, issues: [Finding] } -> { patches: [{issue_fingerprint, diff}] }
GET  /health, /metrics
```
Internal auth: header `X-Internal-Token` shared secret; analyzer is not exposed publicly.

### Static analysis (Day 3)
- Checkout: `git init` + `git fetch --filter=blob:none origin <base> <head>`, detached checkout of head in a temp dir that is always removed. The token travels as an HTTP header via `GIT_CONFIG_*` env vars (never argv, `.git/config` or logs).
- Diff: `git diff --unified=0 base...head` (merge base, like GitHub); only added/modified lines count. Symlinks, `node_modules`/`vendor`/`dist`/`build`, `*.min.js`, files > 1 MB and unsafe paths are skipped.
- Tools run in parallel on changed files only, each with `TOOL_TIMEOUT_SEC`, a minimal env (no secrets) and **bundled configs only** — repo `eslint.config.js`/`.gitleaks.toml` are ignored (D11).
- Severity: gitleaks and semgrep secret rules = critical; semgrep ERROR/WARNING/INFO = high/medium/low; ESLint bug-class rules and parse errors = high, other errors = medium, warnings = low.
- Only findings that overlap changed lines are kept; deduped by fingerprint. Secret values and source lines are never copied from tool output.

### LLM review (Day 4)
- Enabled only when `GEMINI_API_KEY` and `LLM_MODEL` are set (`tools[llm].status = skipped` otherwise).
- Prompt = system prompt (`app/llm/prompts/system.md`) + PR title/description + static findings + diff hunks (`-U3`) with head line numbers (`app/llm/prompts/review.md`). Lines flagged as secrets are **redacted before the diff leaves the analyzer**. PR text and code are declared untrusted data in the system prompt.
- Budget: diff is split per file into batches of `LLM_BATCH_TOKENS`, at most `MAX_DIFF_TOKENS` per PR (flagged / bigger files first; the rest are reported as not reviewed). Up to 3 batches run concurrently.
- Gemini JSON mode with a response schema, 60 s timeout, 3 retries with exponential backoff + jitter on 429/5xx/timeouts. A failed batch is reported, not fatal.
- Output validated item by item with Pydantic; dropped if invalid, `confidence < 0.6`, file not in the diff, or not on an added line; dropped if it repeats a static finding (same fingerprint, or same file + category on overlapping lines).

### PR feedback (worker, Day 4)
1. One review (`event: COMMENT`) on `headSha` with up to 15 inline comments, most severe first. Lines are checked against GitHub's own PR patch first; if GitHub still answers 422 the issues are listed in the summary instead.
2. One summary comment carrying `<!-- faultline-summary -->`, posted by the app. On later pushes it is found (stored id of the PR's previous analysis, else marker + `performed_via_github_app.id`) and **updated**, never duplicated.
3. All tool/LLM text is escaped (`<` → `&lt;`, `@` mentions neutralized) so it cannot inject HTML, fake markers or pings.
4. 401/403/404 while posting → analysis still `completed`, with `error` explaining that comments were not posted. App permissions needed: Pull requests (write), Issues (write).

### LLM finding schema (strict)
```json
{
  "findings": [{
    "file": "src/user.js", "line_start": 42, "line_end": 44,
    "severity": "critical|high|medium|low",
    "category": "bug|security|performance|error-handling|logic",
    "title": "Possible null dereference",
    "explanation": "user can be undefined when ...",
    "suggestion": "Add a guard ...",
    "confidence": 0.0
  }]
}
```
Rules: only report lines inside the diff; drop `confidence < 0.6`; dedupe by `fingerprint = sha1(file+line_start+category+title)`.

## 8. Risk score (0–100)
| Factor | Weight | Signal (normalized 0–1) |
|---|---|---|
| hotspot | 30 | max over changed files of bug-fix commit count, capped at 10 → /10 |
| churn | 20 | avg 90-day churn of changed files, capped at 500 lines → /500 |
| testGap | 20 | 1 if source changed and no test changed, 0.5 if partial, else 0 |
| staticSeverity | 20 | min(1, (4·critical + 2·high + 1·medium) / 10) |
| size | 10 | min(1, lines changed / 400) |
`score = round(Σ weight·signal)`. Store breakdown so UI can explain the score.

## 9. Observability
| Metric | Type | Labels | Service |
|---|---|---|---|
| `faultline_webhooks_total` | counter | event, status | api |
| `faultline_http_request_duration_seconds` | histogram | route, method, code | api |
| `faultline_jobs_total` | counter | queue, status | worker |
| `faultline_job_duration_seconds` | histogram | queue | worker |
| `faultline_queue_depth` | gauge | queue, state | worker |
| `faultline_stage_duration_seconds` | histogram | stage (clone, gitleaks, eslint, semgrep, rag, llm, risk) | analyzer |
| `faultline_llm_tokens_total` | counter | direction, model | analyzer |
| `faultline_llm_errors_total` | counter | reason | analyzer |
| `faultline_fixes_total` | counter | result (verified, failed) | worker |
| `faultline_risk_score` | histogram | — | worker |
Alert rules in `infra/prometheus/alerts.yml`.

## 10. Environment variables (`.env.example`)
```
# shared
NODE_ENV=development
MONGODB_URI=
REDIS_URL=redis://redis:6379
INTERNAL_TOKEN=          # >= 32 chars, openssl rand -hex 32 (weak values are rejected)
# api
API_PORT=4000
WEB_URL=http://localhost:5173
API_URL=http://localhost:4000
JWT_SECRET=              # >= 32 chars
COOKIE_DOMAIN=
COOKIE_SAMESITE=lax      # none (forces Secure) when web and api are on different sites
# github app
GITHUB_APP_ID=
GITHUB_APP_SLUG=
GITHUB_APP_PRIVATE_KEY_BASE64=
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=
GITHUB_WEBHOOK_SECRET=
# analyzer
ANALYZER_URL=http://analyzer:8000
ANALYZER_TIMEOUT_MS=300000   # worker -> analyzer
TOOL_TIMEOUT_SEC=60          # per static tool
MAX_CHANGED_FILES=300
SEMGREP_CONFIGS=p/javascript,p/secrets
GEMINI_API_KEY=
LLM_MODEL=           # a Gemini Flash model
LLM_TIMEOUT_SEC=60
MAX_DIFF_TOKENS=60000        # total per PR
LLM_BATCH_TOKENS=20000       # per Gemini request
LLM_INPUT_USD_PER_MTOK=      # optional, for costUsd
LLM_OUTPUT_USD_PER_MTOK=
EMBEDDING_MODEL=     # a Gemini embedding model
# sandbox
SANDBOX_IMAGE=node:20-bookworm-slim
SANDBOX_TIMEOUT_SEC=180
```

## 11. Deployment
- **web** → Cloudflare Pages (build `apps/web`, env `VITE_API_URL`).
- **backend** (api, worker, analyzer, redis, prometheus, grafana) → one VM (Oracle Cloud free tier / EC2) using `docker-compose.prod.yml`, images from GHCR.
- **cloudflared** container exposes `api.<domain>` (api) and `grafana.<domain>`; analyzer and redis stay private.
- Use one custom domain on Cloudflare (`app.<domain>` + `api.<domain>`) so auth cookies are same-site. Without a custom domain, set cookie `SameSite=None; Secure`.
- GitHub App webhook URL → `https://api.<domain>/api/webhooks/github`. Local dev: `cloudflared tunnel --url http://localhost:4000` or smee.io.
- Worker needs `/var/run/docker.sock` for the sandbox — documented risk in `docs/DECISIONS.md`.
