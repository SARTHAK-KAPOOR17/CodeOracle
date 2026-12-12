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
- **Rate limits in Redis** (fixed window, one atomic Lua `INCR`+`EXPIRE` per hit, shared by all API instances): 1,500 req / 15 min per IP for the API, 30 / 15 min per IP for the login routes, 30 re-runs / hour per user (each re-run spends LLM tokens). Webhooks (HMAC-authenticated) and `/api/health` are not limited. If Redis is unreachable the limiter fails open: it protects against abuse and must not take the API down.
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
