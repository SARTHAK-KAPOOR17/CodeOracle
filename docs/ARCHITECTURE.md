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
   d. (Indexing is a separate `index-repo` job; see "RAG (Day 6)".)
   e. Retrieve related code for the changed functions from the index (if any).
   f. LLM review → validated findings.
   g. Compute risk score from git history + findings.
   h. Return `AnalyzeResponse`.
5. Worker saves issues + risk → posts PR review (inline comments) + upserts summary comment → creates Check Run → status `completed`.
6. If high/critical issues exist (not `secret`: those must be rotated, not patched) and the PR's head branch is in the same repository (not a fork) → enqueue one `autofix` job (`jobId=fix-<analysisId>`) with the 3 worst. PRs from `faultline/fix-*` branches are never analyzed.

## 3. Auto-fix flow (Day 8)
1. Worker `autofix` job creates one `Fix` (status `pending`) per issue, keyed by `analysisId+fingerprint`: a re-delivered job or a re-run never fixes the same finding twice. It stops (fixes `skipped`) if the PR is closed or has new commits.
2. **Rate limits:** each fix attempt spends the daily budgets in Redis (`AUTOFIX_MAX_PER_REPO_PER_DAY`, `AUTOFIX_MAX_PER_INSTALLATION_PER_DAY`, fixed 24 h windows, fail closed); over budget → `skipped` with the reason. The `autofix` queue also has a BullMQ limiter (`AUTOFIX_JOBS_PER_MINUTE`) and concurrency 1.
3. `POST analyzer /v1/fix` with a **read-only token scoped to the one repository** → per issue a validated unified diff (one file, ≤200 changed lines, no mode/rename/binary changes) that passes `git apply --check`.
4. Worker sandbox (`apps/worker/src/sandbox/runner.js`, dockerode via the socket proxy, D15). The token never enters a container: the worker downloads the tarball at `headSha` itself and copies it into a fresh volume.
   - **prep** (network none, root with only CHOWN/DAC_OVERRIDE/FOWNER): unpack, `chown` to uid 1000. No repository code runs.
   - **install** (network on, uid 1000, `SANDBOX_INSTALL_TIMEOUT_SEC`): `git apply --check` + `git apply`; a real `test` script is required (else `no tests`); `npm ci --ignore-scripts` (or `npm install --ignore-scripts` without a lockfile). The patched file is read back here, before any repository code runs.
   - **test** (network **none**, uid 1000, 512 MB, no swap, 1 CPU, 256 pids, `CapDrop ALL`, `no-new-privileges`, read-only root FS, `/tmp` tmpfs, `SANDBOX_TIMEOUT_SEC`, killed on timeout): `npm test`; exit code + last 100 log lines (control characters stripped).
   - Containers and the volume are always removed (`finally`).
5. Tests pass → git data API: blob → tree (base = head commit's tree, file mode kept) → commit (parent `headSha`) → ref `faultline/fix-<pr>-<shortid>` → PR into the PR's head branch, titled `fix: <issue title> (verified by Faultline)`, body with the issue, the change and the test log tail → `Fix` `verified`. Otherwise `failed` with the reason and log tail.
6. The summary comment gets an "Auto-fix" section (`Verified fix: #N` / `Fix attempted, tests failed`). `pull_request.closed` for a `faultline/fix-*` branch sets the Fix to `merged` or `closed` (F3.5).

## 4. Data model (MongoDB, Mongoose)
```js
User         { githubId?, login, avatarUrl, localEmail?, passwordHash?,   // scrypt
               totpSecret, totpPendingSecret,   // AES-256-GCM sealed
               totpEnabledAt, totpLastStep, recoveryCodeHashes: [sha256],
               termsVersion, termsAcceptedAt, createdAt }   // D19; `email` (GitHub) no longer stored
               // partial unique indexes: githubId (numbers only), localEmail (strings only)
Installation { installationId, accountId, accountLogin, accountType, installerGithubId,
               userId, suspended, createdAt }   // userId set only after ownership is verified
Repo         { githubRepoId, fullName, installationId, defaultBranch, isPrivate,
               indexedAt, indexedSha, indexedChunks, active, deactivatedAt, demo, createdAt }
               # deactivatedAt: set when uninstalled/removed; data purged after RETENTION_INACTIVE_REPO_DAYS
               # demo: the seeded /demo repo (installationId 0, githubRepoId 0), never in a user list
Analysis     { repoId, prNumber, prTitle, prAuthor, prUrl, headSha, baseSha, headRef, fromFork,
               status: 'queued'|'running'|'completed'|'failed', error,
               riskScore, riskBreakdown: { hotspot, churn, testGap, staticSeverity, size },  // points
               riskReasons: [string] (≤3), riskHistory: ok|unavailable|not_needed, checkRunId,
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
Fix          { analysisId, repoId, issueIds, fingerprint, title, file,
               status: 'pending'|'verified'|'failed'|'skipped'|'merged'|'closed', reason,
               patch, explanation, testLogTail, branch, prNumber, prUrl, durationMs }
               // unique index: analysisId+fingerprint (one fix per finding, survives re-runs)
CodeChunk    { repoId (ObjectId), sha, file, symbol, kind: 'function'|'class'|'method'|'module',
               lineStart, lineEnd, content, embedding: [Number] }  // collection `codechunks`,
               // written by the analyzer only; index {repoId, sha} + Atlas vector index
```
Models live in `packages/shared/src/models` and are shared by api and worker.

**Installation ownership.** `installation_id` in the install callback comes from the browser and is untrusted. It is linked to the logged-in user only if (a) the installation account is that user's GitHub account, or (b) the `installation.created` webhook recorded that user as the installer (`sender`). Otherwise linking happens when the webhook arrives or when the installer first logs in. An already-linked installation is never re-assigned.

Atlas Vector Search index on `codechunks`: field `embedding`, `numDimensions` = embedding model dims, `similarity: cosine`, filter field `repoId`.

## 5. Queue contracts (`packages/shared/queues.js`)
| Queue | Job data | Options |
|---|---|---|
| `analysis` | `{ analysisId, installationId, repoFullName, prNumber, baseSha, headSha }` | `jobId=repoId-pr-headSha`, attempts 3, backoff exp 5s, concurrency 3 |
| `index-repo` | `{ repoId, installationId, repoFullName, sha? }` (no `sha` = default branch head) | `jobId=repoId-sha`, or `repoId-latest` (removed when done, so one pending per repo); attempts 2, concurrency 1 |
| `autofix` | `{ analysisId, issueIds, installationId, repoFullName, prNumber, headSha, headRef }` | `jobId=fix-analysisId`, attempts 1, concurrency 1, limiter `AUTOFIX_JOBS_PER_MINUTE`/min |
Job ids use `-` separators because BullMQ rejects `:` in custom ids. Job data is validated with the zod schemas in `packages/shared`.
Failed jobs stay in BullMQ failed set (= DLQ); `GET /api/admin/failed-jobs` exposes them.

## 6. REST API (api, prefix `/api`)
| Method | Path | Purpose |
|---|---|---|
| GET | `/auth/github` | Redirect to GitHub OAuth (sign in or create account). `?intent=link` (fully signed in): attach GitHub to the current account |
| GET | `/auth/github/callback` | Exchange code, upsert user, set a **pending** session (2FA next), redirect to web `/auth/callback`. Link intent → `/settings?github=linked\|taken\|failed` |
| POST | `/auth/signup` | `{ email, password, acceptTerms: true }` (12–128 chars, not containing the email name; `acceptTerms` required, D19) → `201 { next: 'setup' }` + pending session; stores `termsVersion` + `termsAcceptedAt`; `409` if the email is taken |
| POST | `/auth/login` | `{ email, password }` → `{ next: 'setup'\|'verify' }` + pending session; `401 Incorrect email or password` (same for unknown emails) |
| POST | `/auth/2fa/setup` | Pending or full session, 2FA not yet on → `{ secret, otpauthUrl, qrSvg, periodSec }` (new secret each call) |
| POST | `/auth/2fa/enable` | `{ code }` → `{ recoveryCodes: [10] }` (shown once) + full session |
| POST | `/auth/2fa/verify` | `{ code }` or `{ recoveryCode }` → `{ recoveryCodesLeft }` + full session |
| POST | `/auth/2fa/recovery-codes` | Full session, `{ code }` → new `{ recoveryCodes }`, old ones invalid |
| POST | `/auth/terms/accept` | Pending or full session, `{ accept: true, version: LEGAL_VERSION }` → `{ terms: { version, accepted: true } }`; records version + time (no IP). `400` for an outdated version |
| GET | `/account/export` | Full session (terms not required) → JSON download of everything stored about the user (account without secrets, installations, repos, analyses, issues, fixes) |
| POST | `/account/delete` | Full session, `{ code, confirm: 'DELETE' }` (current 2FA code) → uninstalls the App from each of the user's installations on GitHub (`DELETE /app/installations/:id`; 404 = already gone), then deletes user, installations, repos, analyses, issues, fixes, code chunks → `204` + cookie cleared. If GitHub fails nothing is deleted |
| POST | `/auth/logout` | Clear cookie |
| GET | `/me` | Current user, also for pending sessions: `{ id, login, avatarUrl, email, hasGitHub, hasPassword, terms: { version, accepted, acceptedAt }, twoFactor: { enabled, verified, recoveryCodesLeft } }`. `email` is the sign-in email only (the GitHub profile email is not collected) |
| GET | `/install/url` | GitHub App install URL |
| GET | `/install/callback` | Post-install redirect, link installation to user |
| GET | `/repos` | User's repos + last risk |
| GET | `/repos/:id/analyses?page=` | PR analyses |
| GET | `/analyses/:id` | Analysis (incl. `riskScore`, `riskBreakdown` in points, `riskReasons`, `riskHistory`) + issues + fixes |
| POST | `/analyses/:id/rerun` | Re-enqueue a `completed`/`failed` analysis → 202 `{ analysis }`. Needs a JSON body (415 otherwise, CSRF guard); 409 if queued/running or repo inactive; 404 if not the user's. Clears `analyzedAt` so the analyzer + LLM run again; keeps `reviewPostedAt`/`reviewId` (same head SHA, so no second inline review) and `summaryCommentId` (the summary is updated in place). Job id `repoId-prNumber-headSha-rerun-N` |
| GET | `/stats/overview` | `{ repos, analyses, prsAnalyzed, completed, failed, avgRisk, issues{critical,high,medium,low,total}, llm{inputTokens,outputTokens,costUsd}, riskOverTime[{date,analyses,avgRisk}] (30 days, UTC), recent[] }` for the user's active repos. Fix success rate is added with auto-fix (Day 8) |
| GET | `/demo` | Public, no session (F4.6): the seeded demo repo (`Repo.demo: true`) → `{ repo, items[], stats{analyses, issues, fixesVerified, avgRisk} }`; `404 The demo is not set up` until `npm run seed:demo -w apps/api` |
| GET | `/demo/analyses/:id` | Public: one demo analysis, same shape as `/analyses/:id`; any analysis outside the demo repo is a `404` |
| POST | `/webhooks/github` | Webhook receiver (raw body!) |
| GET | `/health` | Ops (metrics are on `METRICS_PORT`, §9) |

**Terms (D19):** `/repos`, `/analyses`, `/stats` and `/install/url` answer `403 { code: 'terms_required' }` until the user has accepted the current `LEGAL_VERSION` (`packages/shared/src/privacy.js`); `/me`, `/auth/*` and `/account/*` stay open.

**Sessions (D16):** JWT in an httpOnly cookie. After the first factor (password or GitHub) it is *pending* (`mfa: false`, 10 min) and opens only `/me` and `/auth/2fa/*`; every other route answers `401 Two-factor authentication required`. After the code it is full (`mfa: true`, 7 days). All POST auth routes require `application/json` (CSRF guard).

Rate limits (Redis, D13): 1,500 req/15 min per IP on `/api` (not webhooks or `/health`), 30/15 min per IP on `/auth/github*`, 30/15 min per IP on `/auth/login` + `/auth/signup`, 10 failed passwords/15 min per email and 5 failed codes/15 min per user (these two fail closed: `503` if Redis is down), 30 re-runs/hour per user. Webhooks: after 30 invalid signatures in 15 min an IP gets `429` for the rest of the window (valid deliveries are never counted). Auto-fix budgets: §3. Over the limit → `429` with `Retry-After`; `RateLimit-Limit`/`RateLimit-Remaining` headers on every limited response.

## 7. Analyzer API (FastAPI, prefix `/v1`)
```python
POST /v1/analyze  AnalyzeRequest  { repo_full_name, token, base_sha, head_sha, pr_title, pr_body,
                                    repo_id? }   // repo_id enables related-code retrieval
                  AnalyzeResponse { findings: [Finding], risk: Risk | null, files_changed: int,
                                    llm_tokens: {input, output}, duration_ms,
                                    tools: [{ name: gitleaks|eslint|semgrep|llm,
                                              status: ok|failed|timeout|skipped,  // + rag, risk
                                              duration_ms, findings, error }] }
                  Errors: 401 bad internal token, 422 invalid request (input never echoed),
                          502 clone/fetch failed (worker retries). A failing tool does not
                          fail the request; it is reported in `tools`.
Risk              { score: 0-100, level: low|medium|high,
                    factors: [{ name: hotspot|churn|test_gap|static_severity|size,
                                weight, signal: 0-1, points }],
                    reasons: [string] (≤3, biggest first), history: ok|unavailable|not_needed }
                    // history "unavailable": git log failed; hotspot/churn count 0, tools[risk]=failed
Finding           { source, rule_id, file, line_start, line_end, severity, category, title,
                    explanation, suggestion, confidence, fingerprint }
POST /v1/index    { repo_id, repo_full_name, token, sha }
                  -> { status: indexed|skipped, chunks, files, skipped_files, truncated,
                       duration_ms, reason }   // skipped = RAG not configured
                  Errors: 422 (input never echoed), 502 clone failed, 503 secret scan or
                          embedding failed (worker retries).
POST /v1/fix      { repo_full_name, token, head_sha,
                    issues: [{ id, file, line_start, line_end, severity: critical|high,
                               category (not secret), title, explanation, suggestion }] (1–3) }
                  -> { fixes: [{ issue_id, status: ok|invalid|skipped|failed, diff, explanation,
                                 error, mode: 100644|100755 }], llm_tokens, duration_ms }
                  // ok = validated diff that applies cleanly; file content is secret-redacted
                  // before the LLM sees it (fails closed). 502 if the checkout fails.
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

### RAG (Day 6)
- **Triggers** (`index-repo` job): `installation.created` and `installation_repositories.added` for repos without an index, and the first analysis of a repo whose `indexedSha` is unset (that analysis runs without context; later ones get it). The worker resolves the default branch head, skips if `indexedSha` already equals it, calls `/v1/index`, then sets `indexedSha`, `indexedAt`, `indexedChunks`. Re-indexing on pushes to the default branch is not done yet (incremental re-indexing is out of scope in the PRD).
- **Indexing:** shallow (`--depth=1`) checkout of the commit → tracked `.js .jsx .mjs .cjs .ts .tsx .mts .cts` files, skipping `node_modules`/`vendor`/`dist`/`build`, `*.min.*`, `*.d.ts`, files > 200 KB, symlinks and minified-looking files; at most `INDEX_MAX_FILES` files and `INDEX_MAX_CHUNKS` chunks.
- **Secrets:** Gitleaks scans every selected file and flagged lines are replaced by `// [redacted: possible secret]` **before** chunking, so secrets reach neither Gemini nor Mongo. If the scan fails, nothing is indexed (fail closed, 503).
- **Chunks** (tree-sitter, JS/TS/TSX grammars): top-level functions (incl. `const f = () => {}`), classes (method bodies elided to `{ ... }`), methods (`Class.method`), plus one module chunk with the remaining top-level code (imports, constants, types). Leading doc comments are included. Chunks over ~1,500 tokens are split into line-aligned parts.
- **Embeddings:** `EMBEDDING_MODEL` with `output_dimensionality = EMBEDDING_DIMENSIONS`, batches of 100, 3 retries with backoff on 429/5xx/timeouts; `RETRIEVAL_DOCUMENT` for chunks, `RETRIEVAL_QUERY` for lookups.
- **Store:** the new snapshot is inserted first, then older snapshots of the repo are deleted (search never sees an empty index; a failed write removes only the partial new snapshot).
- **Vector index:** `docs/atlas-vector-index.json`, index name `codechunk_embedding` on `codechunks`.
- **Retrieval** (during `/v1/analyze`, only when the LLM review runs and `repo_id` is sent): changed functions = head-version chunks overlapping added lines (max 20). For each: (a) `$vectorSearch` top 8 filtered by `repoId`, (b) callers = chunks containing the symbol name as a whole identifier (max 5; generic names like `get`/`render` skipped). The index's own copy of the changed function is excluded. Callers rank first, then similar code by score; deduped and trimmed to `CONTEXT_TOKEN_BUDGET` per LLM request, under "Related code" in the prompt (context only; findings must still be on `+` lines and name the affected caller). Retrieval errors are reported in `tools[rag]`, never fail the analysis.

### PR feedback (worker, Day 4)
1. One review (`event: COMMENT`) on `headSha` with up to 15 inline comments, most severe first. Lines are checked against GitHub's own PR patch first; if GitHub still answers 422 the issues are listed in the summary instead.
2. One summary comment carrying `<!-- faultline-summary -->`, posted by the app. On later pushes it is found (stored id of the PR's previous analysis, else marker + `performed_via_github_app.id`) and **updated**, never duplicated.
3. All tool/LLM text is escaped (`<` → `&lt;`, `@` mentions neutralized) so it cannot inject HTML, fake markers or pings.
4. 401/403/404 while posting → analysis still `completed`, with `error` explaining that comments were not posted. App permissions needed: Pull requests (write), Issues (write), Checks (write), and Contents (write) for auto-fix branches (Day 8).
5. Risk (Day 7): the summary comment starts with the score and its top reasons. A `Faultline Risk` check run on `headSha`: `success` < `RISK_WARN_AT` (40) ≤ `neutral` < `RISK_FAIL_AT` (70) ≤ `failure`; its page shows the factor table. Created once per analysis and updated afterwards (`checkRunId`); a 403 (no Checks permission) leaves the analysis `completed` with an `error`.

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
| `faultline_webhooks_total` | counter | event, status (processed, ignored, error, invalid_signature, rate_limited) | api |
| `faultline_http_request_duration_seconds` | histogram | route, method, code | api |
| `faultline_jobs_total` | counter | queue, status | worker |
| `faultline_job_duration_seconds` | histogram | queue | worker |
| `faultline_queue_depth` | gauge | queue, state (waiting, active, delayed, failed, completed); refreshed every 15 s | worker |
| `faultline_llm_cost_usd_total` | counter | — (estimate; needs `LLM_*_USD_PER_MTOK`) | worker |
| `faultline_stage_duration_seconds` | histogram | stage (clone, diff, gitleaks, eslint, semgrep, rag, llm, risk, index, fix) | analyzer |
| `faultline_stage_total` | counter | stage, status | analyzer |
| `faultline_llm_requests_total` | counter | model, status (ok, error); every attempt, retries included | analyzer |
| `faultline_analyzer_http_request_duration_seconds` | histogram | handler, method, status (prometheus-fastapi-instrumentator) | analyzer |
| `faultline_llm_tokens_total` | counter | direction, model | analyzer |
| `faultline_llm_errors_total` | counter | reason | analyzer |
| `faultline_fixes_total` | counter | result (verified, failed, skipped) | worker |
| `faultline_fixes_generated_total` | counter | result (ok, invalid, skipped, failed) | analyzer |
| `faultline_risk_score` | histogram | — | worker |
Plus the default process metrics (`process_*`, `nodejs_*`, `python_*`) and Redis via `redis-exporter`.

**Where they are served.** api and worker expose `GET /metrics` on `METRICS_PORT` (9464), a separate HTTP server that is never published or routed through the tunnel (the worker's also has `GET /health` for its container healthcheck). The analyzer serves `/metrics` on its own port, which is internal only. Prometheus scrapes all of them every 15 s (`infra/prometheus/prometheus.yml`). HTTP `route` labels are the matched Express route pattern relative to `/api` (`/analyses/:id`), never the raw URL, so ids cannot inflate label counts.

**Alerts** (`infra/prometheus/alerts.yml`): `QueueBacklog` (> 50 waiting jobs in a queue for 5 min), `LLMErrorRate` (> 10 % of LLM calls failing for 5 min), `ServiceDown` (a scrape target down 2 min), `JobFailures` (> 5 jobs failed for good in 15 min). They show in Prometheus and Grafana; no notification channel is configured.

**Dashboard**: Grafana is provisioned with the Prometheus datasource and `infra/grafana/provisioning/dashboards/faultline.json` (services up, webhooks/min, queue depth, job duration p50/p95, analyzer stage p95, LLM tokens, requests and cost, fix success rate, risk score distribution, error rate).

## 10. Environment variables (`.env.example`)
```
# shared
NODE_ENV=development
MONGODB_URI=
REDIS_URL=redis://redis:6379
REDIS_PASSWORD=          # requirepass; compose sets REDIS_URL=redis://:<password>@redis:6379
INTERNAL_TOKEN=          # >= 32 chars, openssl rand -hex 32 (weak values are rejected)
# api
API_PORT=4000
WEB_URL=http://localhost:5173
API_URL=http://localhost:4000
JWT_SECRET=              # >= 32 chars
TOTP_ENCRYPTION_KEY=     # optional, >= 32 chars; seals 2FA secrets (default: derived from JWT_SECRET)
METRICS_PORT=9464        # api and worker /metrics; internal only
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
SEMGREP_CONFIGS=faultline   # bundled rules; registry packs need a commercial license (LEGAL.md)
GEMINI_PAID_TIER=false      # LLM + RAG run only when true (paid tier: no training on prompts)
GEMINI_API_KEY=
LLM_MODEL=           # a Gemini Flash model
LLM_TIMEOUT_SEC=60
MAX_DIFF_TOKENS=60000        # total per PR
LLM_BATCH_TOKENS=20000       # per Gemini request
LLM_INPUT_USD_PER_MTOK=      # optional, for costUsd
LLM_OUTPUT_USD_PER_MTOK=
EMBEDDING_MODEL=     # a Gemini embedding model; RAG needs it + GEMINI_API_KEY + MONGODB_URI
EMBEDDING_DIMENSIONS=768     # = numDimensions of the Atlas vector index
CONTEXT_TOKEN_BUDGET=6000    # related code per LLM request
INDEX_MAX_FILES=3000
INDEX_MAX_CHUNKS=10000
ANALYZER_INDEX_TIMEOUT_MS=900000   # worker -> analyzer /v1/index
RISK_WARN_AT=40                    # risk check: success below, neutral from here
RISK_FAIL_AT=70                    # risk check: failure at or above
# sandbox / auto-fix (Day 8)
AUTOFIX_ENABLED=true               # false: no auto-fix, no Docker access needed
SANDBOX_IMAGE=node:20-bookworm     # needs git + npm (slim images have no git)
SANDBOX_TIMEOUT_SEC=300            # npm test, no network
SANDBOX_INSTALL_TIMEOUT_SEC=180    # git apply + npm ci, network on
ANALYZER_FIX_TIMEOUT_MS=300000     # worker -> analyzer /v1/fix
AUTOFIX_MAX_PER_REPO_PER_DAY=10    # rate limits (Redis, 24 h windows)
AUTOFIX_MAX_PER_INSTALLATION_PER_DAY=30
AUTOFIX_JOBS_PER_MINUTE=4          # BullMQ limiter on the autofix queue
DOCKER_HOST=tcp://docker-proxy:2375  # set by docker-compose (socket proxy, D15)
# monitoring
GRAFANA_ADMIN_PASSWORD=            # Grafana "admin" login
# production only (docker-compose.prod.yml)
GHCR_OWNER=                        # lowercase GitHub owner of the GHCR images
TUNNEL_TOKEN=                      # Cloudflare Tunnel token
GRAFANA_URL=                       # https://grafana.<domain>
```

## 11. Deployment
- **web** → Cloudflare Pages (build `apps/web`, env `VITE_API_URL`).
- **backend** (api, worker, analyzer, redis, prometheus, grafana) → one VM (Oracle Cloud free tier / EC2) using `docker-compose.prod.yml`, images from GHCR.
- **CI** (`.github/workflows/ci.yml`, every PR and push to main): JS lint, format check, tests, web build and `npm audit`; Python ruff and pytest; Docker build of api, worker and analyzer.
- **Deploy** (`.github/workflows/deploy.yml`, push to main): runs CI, then pushes `ghcr.io/<owner>/faultline-{api,worker,analyzer}` tagged with the commit sha and `latest`, SSHes to the VM to check out that commit and `docker compose pull && up -d --wait` with `IMAGE_TAG=<sha>`, and deploys the web build to Cloudflare Pages. Step by step: `docs/DEPLOYMENT.md`.
- **cloudflared** container exposes `api.<domain>` (api) and `grafana.<domain>`; analyzer and redis stay private.
- Use one custom domain on Cloudflare (`app.<domain>` + `api.<domain>`) so auth cookies are same-site. Without a custom domain, set cookie `SameSite=None; Secure`.
- GitHub App webhook URL → `https://api.<domain>/api/webhooks/github`. Local dev: `cloudflared tunnel --url http://localhost:4000` or smee.io.
- Worker reaches Docker only through `docker-proxy` (filtered API on an internal network) for the sandbox — documented risk in `docs/DECISIONS.md` (D15).
