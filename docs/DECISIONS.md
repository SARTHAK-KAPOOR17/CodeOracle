# Design Decisions — Faultline

Each entry: decision, why, trade-off. Interviewers will ask about these — keep it updated.

### D1. Node for orchestration, Python for AI
- **Why:** webhooks, GitHub API calls and queues are I/O-bound (Node is good at it); tree-sitter, Semgrep, embeddings and LLM SDKs have the best Python ecosystem.
- **Trade-off:** two runtimes, an internal HTTP hop, shared contracts must be kept in sync (documented in ARCHITECTURE.md).

### D2. BullMQ (Redis) instead of Kafka
- **Why:** we need job semantics (retries, backoff, delays, DLQ, dedupe by jobId), not an event log. Load is hundreds of jobs/hour, not millions of events/sec.
- **Trade-off:** no long-term event replay; fine for this workload.

### D3. Diff-only analysis + RAG context
- **Why:** sending a whole repo to an LLM is expensive, slow and noisy. Diff + retrieved related code gives precision at low token cost.
- **Trade-off:** bugs entirely outside changed code are not reported (by design — we review the PR).

### D4. AST (tree-sitter) chunking instead of fixed-size chunks
- **Why:** function-level chunks keep semantic units intact, so retrieval returns complete, meaningful code and caller lookups work.
- **Trade-off:** language-specific grammars (JS/TS only for now).

### D5. Static tools + LLM, not LLM alone
- **Why:** Gitleaks/ESLint/Semgrep are deterministic and cheap; the LLM adds reasoning on top. Static findings also ground the LLM prompt.
- **Trade-off:** more moving parts and tool versions to pin.

### D6. Heuristic risk score instead of an ML model
- **Why:** explainable (every point traces to a factor), needs no training data, based on well-known research signals (hotspots, churn, test gaps).
- **Trade-off:** weights are hand-tuned; next step is calibrating them using the historical eval.

### D7. Verified fixes only
- **Why:** an unverified AI fix is noise; running the repo's own tests filters out broken patches.
- **Trade-off:** repos without tests get no auto-fix PRs (only suggestions).

### D8. Sandbox via Docker socket in the worker
- **Why:** simplest way to run isolated containers on a single VM.
- **Risk:** access to `/var/run/docker.sock` is root-equivalent on the host.
- **Mitigations:** test step runs with network disabled, CapDrop ALL, non-root user, memory/CPU/PID limits, timeout, containers + volumes always removed; worker is not exposed to the internet. **Production upgrade path:** gVisor/Firecracker or a separate sandbox host.

### D9. MongoDB Atlas Vector Search instead of a separate vector DB
- **Why:** keeps the MERN stack, one database for app data and embeddings, free tier available.
- **Trade-off:** vector search requires Atlas (not plain local Mongo).

### D10. GitHub App (not personal access tokens)
- **Why:** user chooses exact repos, short-lived installation tokens, fine-grained permissions, webhooks built in.

### D11. Static tools use bundled configs, never the repository's
- **Why:** ESLint 9 configs are JavaScript (`eslint.config.js`), so loading a PR's config would execute attacker-controlled code inside the analyzer, which holds `INTERNAL_TOKEN`, the Gemini key and the Mongo URI. A PR could also add a `.gitleaks.toml` that allowlists its own secrets. The analyzer therefore always passes its own pinned configs (ESLint recommended rules, gitleaks defaults, semgrep `p/javascript` + `p/secrets`), runs tools with a minimal environment, and only on changed files.
- **Trade-off:** repo-specific lint rules, plugins and TypeScript parsing are not applied, so some findings differ from what the team sees locally. **Upgrade path:** run repository configs inside the Day 8 sandbox (no network, no secrets).

### D12. RAG: pymongo's async client, fail-closed secret scan, index jobs per repo
- **pymongo `AsyncMongoClient` instead of Motor.** The plan named Motor, but MongoDB deprecated it in favour of pymongo's built-in async API (same vendor, same driver, no extra package). Only the analyzer talks to `codechunks`.
- **Secrets are redacted before chunking, and a failed scan aborts indexing.** Indexing sends a whole repository to the embedding API and stores it in our database, so a missed secret would be copied twice. Gitleaks (bundled config, D11) runs on every indexed file; if it cannot run, nothing is indexed.
- **Index jobs without a sha resolve the default branch in the worker**, so the API's webhook handlers stay fast (no GitHub calls) and one `repoId-latest` job per repo can be pending at a time.
- **No context on a repo's very first analysis.** Indexing is queued instead of blocking the review; the first PR is reviewed on the diff alone (as on Day 4).


### D13. Security hardening pass (dependencies, rate limits, Redis auth)
- **Dependencies upgraded for published advisories:** Mongoose 8 → 9 (MongoDB driver 7.9: SRV-redirect, reply-leak and OIDC advisories), zod 3 → 4 (memory exhaustion on oversized collections), React Router 6 → 7 (open redirect, ReDoS). `npm audit --omit=dev` must stay at 0.
- **Rate limits in Redis** (fixed window, one atomic Lua `INCR`+`EXPIRE` per hit, shared by all API instances): 1,500 req / 15 min per IP for the API, 30 / 15 min per IP for the login routes, 30 re-runs / hour per user (each re-run spends LLM tokens). Webhooks (HMAC-authenticated) and `/api/health` are not limited. If Redis is unreachable the limiter fails open: it protects against abuse and must not take the API down. Each Redis call gives up after 1 s: the connection is shared with BullMQ (`maxRetriesPerRequest: null`), so without that timeout a request would wait for Redis forever.
- **Redis requires a password** (`REDIS_PASSWORD`) even on the private Docker network, and runs as non-root with a read-only filesystem and no capabilities.
- **Indexer memory is capped** at 50 MB of source per run.
- **PR links are https-only** (validated on ingest, checked again before rendering).

### D14. Bug Risk Score details (Day 7)
The weights and caps are ARCHITECTURE §8. Choices the formula leaves open:
- **History comes from the PR's base commit**, not its head: the score measures how fragile the code being changed has been; the PR's own commits are covered by `size`. Windows (12 months, 90 days) are counted back from the base commit's date, so a re-run gives the same score.
- **No extra fetch.** The analysis checkout is already a blobless fetch of base and head with full history. The hotspot log (`--name-only`) needs only commits and trees. The churn log (`--numstat`) fetches the blobs it needs on demand, so it is limited to 90 days, the PR's 50 most-changed source files and a 60 s timeout. If either log fails, the score is still returned with hotspot and churn at 0, `history: "unavailable"` and `tools[risk] = failed`.
- **Bug-fix messages** match `fix/fixes/fixed, bug(s), hotfix(es), patch/patches/patched, issue(s)` as whole words. The plan's `\b(fix|bug|hotfix|patch|issue)\b` misses "Fixes #12" and "fixed"; "debugger" or "prefix" still do not match. Merge commits are not counted.
- **Which files count:** hotspot and churn use source files only (code extensions, not tests). Size ignores lockfiles. Test gap: no source changed → 0; sources changed and no test → 1; some tests changed but a source file has no test with the same name (`orders.js` ↔ `orders.test.js`, `test_orders.py`) → 0.5.
- **`staticSeverity` counts every finding on the changed lines**, including the LLM's, since they are reported the same way.
- **Rounding is half up** (40.5 → 41), matching JavaScript's `Math.round` in the dashboard; Python's `round` would give 40.
- **The check never blocks on its own failure:** no Checks permission (403) is reported on the analysis, transient GitHub errors retry the job. Whether a `failure` conclusion blocks merging is up to the repo's branch protection.

### D15. Auto-fix sandbox: Docker access, isolation and rate limits (Day 8)
- **The risk:** creating containers needs the Docker API, and access to `docker.sock` is root on the host: a compromised worker could start a privileged container that mounts `/`. The repository code under test is untrusted, and so is the LLM-written patch (CLAUDE.md rule 4).
- **Mitigations for Docker access:** the worker never mounts the socket. It talks to `tecnativa/docker-socket-proxy` on an internal network (`DOCKER_HOST=tcp://docker-proxy:2375`), which allows only the containers, volumes and images endpoints (no exec, networks, build, system, swarm, secrets). The proxy is not reachable from the analyzer, the API or the internet. This narrows the API; it does not make it safe. Verified through the proxy: starting an exec and the networks API get `403`, but the proxy does not inspect request bodies, so whoever controls the worker can still create a privileged container or one with host mounts. The worker therefore holds no inbound ports and runs read-only with no capabilities. A rootless Docker daemon or gVisor (`runsc`) on the VM is the next step if the threat model grows. `AUTOFIX_ENABLED=false` removes the need for Docker.
- **Mitigations for code in the sandbox:** the installation token never enters a container (the worker downloads the tarball and copies it in). Install scripts are disabled (`--ignore-scripts`). Tests run as uid 1000 with no network, no capabilities, `no-new-privileges`, a read-only root FS, 512 MB without swap, 1 CPU, 256 pids and a timeout, then the container is killed and everything removed. Verified on a real daemon: no network, `CapEff` 0, `/etc` and `/usr` read-only, no `docker.sock`, no secrets in the environment.
- **Known gap:** dependency install has network access (needed for `npm ci`), but it runs no repository code (`--ignore-scripts`).
- **What a fix may change:** one file per fix, at most 200 changed lines, no mode, rename or binary changes; the diff must apply with `git apply --check` in the analyzer and again in the sandbox. The committed content is read back after install, before tests run, so tests cannot alter what gets committed. File content is secret-redacted before it reaches the LLM.
- **When fixes are attempted:** only for critical/high issues that are not leaked secrets (those must be rotated), only for PRs whose head branch is in the same repository (a fix PR cannot target a fork), only on the analyzed commit of an open PR. Faultline's own `faultline/fix-*` PRs are never analyzed (no loops).
- **Rate limits (cost control):** each attempt spends LLM tokens and minutes of CPU, so attempts are capped per repository (10/day) and per installation (30/day) in Redis; the `autofix` queue runs one job at a time with a BullMQ limiter (4/min). The budget **fails closed** (no Redis, no fix), unlike the API limiter, because a fix is optional and expensive.
- **The analyzer gets a narrower token** for fixes: read-only contents, this repository only.
- **Sandbox image:** `node:20-bookworm` (git + npm, uid 1000 `node`). The `-slim` image has no git.

### D16. Accounts: GitHub or email + password, authenticator-app 2FA required for everyone
- **Two ways in, one account each.** "Continue with GitHub" creates the account on first use (as before); "Create account" uses email + password. Accounts are never merged by email (an attacker could register a victim's GitHub email). An email account connects GitHub explicitly from Settings (`?intent=link`, only with a fully signed-in session); a GitHub identity can belong to one account only. Installations are owned through the GitHub identity, so an email-only account must connect GitHub before installing the app.
- **Passwords:** scrypt (N=2^15, r=8, p=1, 16-byte salt, parameters stored with the hash), 12–128 characters, must not contain the email name. Unknown emails run a dummy hash and get the same error, so sign-in does not reveal which emails exist (sign-up must, with a `409`; it is rate-limited).
- **2FA is TOTP (RFC 6238: SHA-1, 6 digits, 30 s)**, implemented with `node:crypto` and checked against the RFC test vectors, so it works with every authenticator app. Codes from the previous and next window are accepted (clock drift); the last used time step is stored and each code works once (replay protection, atomic update). Secrets are AES-256-GCM sealed at rest (`TOTP_ENCRYPTION_KEY`, or a key derived from `JWT_SECRET` with HKDF). Enrollment needs a first valid code before 2FA is on; it cannot be restarted afterwards (no silent secret swap). 10 recovery codes (50 bits each, stored as SHA-256) are shown once and can be regenerated with a current code.
- **Required for all:** the session after the first factor is a 10-minute *pending* JWT that opens only `/me` and the 2FA routes. Sessions issued before 2FA existed carry no `mfa` claim and count as pending, so existing users set up 2FA at their next visit. The install callback also requires a full session.
- **Brute force:** 5 failed codes per user and 10 failed passwords per email per 15 minutes, plus 30 sign-in/sign-up requests per IP. These counters **fail closed** (Redis down → `503`), unlike the general API limiter. Trade-off: someone who knows a user's email can lock their password sign-in for 15 minutes; GitHub sign-in still works.
- **QR code** rendered server-side as SVG with `qrcode` (no runtime dependencies, audit clean) and shown in an `<img>` data URL, so markup inside it can never run in the page.
- **Not built yet (needs an email provider, which the stack does not have):** email verification and "forgot password". Until then a user who forgets the password signs in with GitHub if connected; there is no self-service reset.


### D17. Monitoring and deployment (Day 9)
- **Metrics are never public.** api and worker serve `/metrics` from a second HTTP server on `METRICS_PORT` (9464), not on the API port the tunnel routes, so request counts, route names and queue sizes cannot be read from the internet. The analyzer serves `/metrics` on its own port, which is internal only. Prometheus has no published port in production; Grafana is reachable only through the tunnel, with an admin password and (recommended) a Cloudflare Access policy.
- **Bounded labels.** HTTP metrics use the matched route pattern relative to `/api` (`/analyses/:id`), never the raw URL; unmatched requests share one `unmatched` label. Webhook `event` comes only from signed deliveries.
- **LLM error rate needs a denominator,** so the analyzer counts every LLM call attempt (`faultline_llm_requests_total`, retries included) next to the existing error counter. `LLMErrorRate` = errors / attempts over 5 min, and only fires when there was traffic.
- **Cost is an estimate** from token counts and `LLM_*_USD_PER_MTOK`; with no prices set the cost panel stays at 0.
- **No alert notifications yet.** Alerts are visible in Prometheus and Grafana; email/Slack routing (Alertmanager) is left out to keep the VM small.
- **Deploys ship only green builds.** `deploy.yml` runs the whole CI workflow first. Images are tagged with the commit sha and `latest`; the VM checks out that commit (compose and monitoring config) and runs exactly `IMAGE_TAG=<sha>`, so a deploy is reproducible and rolls back by sha. `up --wait` fails the job if a healthcheck does not pass.
- **SSH host key is pinned** with `VM_KNOWN_HOSTS`; without it the job falls back to trust-on-first-use and warns. The deploy key is dedicated, and the job runs in a `production` environment so reviewers can be required.
- **The VM publishes no ports.** cloudflared dials out; only `api.<domain>` and `grafana.<domain>` are routed. SSH (22) is the only inbound port, for the deploy job.

### D18. Demo mode, evaluation and load-test method (Day 10)
- **Demo data lives in MongoDB, flagged `Repo.demo: true`,** with `installationId` 0 and `githubRepoId` 0, which no GitHub installation or repository can have. The signed-in routes also exclude `demo: true` explicitly, so the demo can never appear in a user's list even if an installation id 0 existed. The public `/api/demo` routes can only read that one repo; any other analysis id is a `404`. The sample data is invented and has no GitHub links, and every demo page carries a "Demo data" banner.
- **The eval runs the real analyzer pipeline** (same tools, filtering to changed lines, dedupe and risk) on a local clone: it swaps only the checkout step for a `git worktree`, so no GitHub token is needed and nothing is sent to GitHub. "Introducing commit" = the commit `git blame` (at the fix's parent) attributes most of the fixed lines to. This is a proxy with known blind spots (bugs introduced by deleting code, fixes that touch innocent lines), stated next to every result.
- **Results are published as measured,** including the weak static-only numbers (2/50). They show why the LLM review exists; they are not tuned.
- **The load test sends real signed webhooks** to an isolated stack and checks idempotency in MongoDB (analyses created = unique deliveries), not only HTTP status codes. Its jobs cannot complete without a real GitHub App, so worker capacity is estimated from measured analysis times, not from the load test.

### D19. Legal and privacy baseline; light theme by default
- **Terms acceptance is recorded and enforced on the server,** not only in the UI: sign-up requires `acceptTerms: true`, other users accept on `/accept-terms`, and the dashboard API returns `403 terms_required` until the current `LEGAL_VERSION` is accepted. Only the version and time are stored, not the IP (minimization). Data export and deletion never require accepting.
- **Account deletion uninstalls the GitHub App first** (GitHub API), then deletes all data. Otherwise the next webhook would store data again for an installation nobody owns. If uninstalling fails, nothing is deleted and the user can retry.
- **Retention runs in the worker** (daily timer, not a queue: idempotent and cheap) with defaults of 180 days for analyses and 30 days after a repo is removed. The demo repo is exempt.
- **AI only on Gemini's paid tier** (`GEMINI_PAID_TIER=true` required): on the unpaid tier Google may use submitted code to improve its products, which the Privacy Policy rules out, and unpaid use is not allowed for EEA/UK users.
- **Own Semgrep rules instead of the Semgrep Registry:** the registry's rules license allows internal use only and forbids offering them "as a service". `faultline.yml` (14 rules, validated with `semgrep --validate` and a sample with good and bad lines) is the default; registry packs need a commercial license.
- **Cookie notice, not a consent banner:** Faultline sets only strictly necessary cookies and loads no third-party scripts, so asking for consent would be misleading. The notice says so; anything optional added later must be opt-in.
- **No age gate or parental-consent flow** (owner's decision): Faultline is a developer tool not directed at children, which the Privacy Policy states.
- **Light theme is the default,** with dark and system options stored in `localStorage` and applied before first paint. Existing dark-only Tailwind classes got light counterparts (`light dark:original`) chosen for WCAG AA contrast on white; both themes were audited for text contrast.
