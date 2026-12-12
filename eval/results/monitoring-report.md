# Monitoring report: load test, 12 Dec 2026

What Prometheus recorded while `eval/k6/webhooks.js` ran twice against a full local stack.
Every number below comes from the Prometheus API (`up`, `faultline_*`, process, Node.js and
redis-exporter metrics) or from MongoDB, not from k6.

## Setup

| | |
|---|---|
| Stack | api, worker, analyzer, Redis 7, MongoDB 7 (local container), Prometheus v3.4.1, Grafana 11.6.1, redis-exporter v1.72.0. Same images and config as `docker-compose.yml` |
| Host | Windows laptop, Docker Desktop. One container per service, no resource limits |
| Secrets | generated for the test; the GitHub App was fake, so jobs could not reach GitHub |
| Load | 2 runs × 100 virtual users × 1 minute (10:15:44–10:16:48 and 10:17:34–10:18:37 UTC); every 5th request re-sent an earlier delivery |
| Window analyzed | 10:14:44–10:22 UTC |

## 1. Scrape targets

| Target | Up |
|---|---|
| api (`api:9464`) | ✅ |
| worker (`worker:9464`) | ✅ |
| analyzer (`analyzer:8000/metrics`) | ✅ |
| redis (`redis-exporter:9121`) | ✅ |
| prometheus | ✅ |

All five were up for the whole window, so `ServiceDown` never fired.

## 2. API

| Metric | Value |
|---|---|
| Webhook deliveries (k6) | 44,606 (22,247 + 22,359), all answered `202` |
| `faultline_webhooks_total{event="pull_request",status="processed"}` | ≈ 43,820 (Prometheus `increase()` estimate; the gap is extrapolation at the window edges) |
| Peak webhook rate (30 s rate) | **402 req/s** |
| Webhook latency inside the API, p50 / p95 / p99 | **187 ms / 413 ms / 485 ms** (histogram estimate) |
| Latency seen by k6, p50 / p95 / p99 (run 2) | 256 ms / 351 ms / 484 ms |
| 5xx responses | **0** |
| Invalid signatures / rate-limited | 0 / 0 |
| Peak CPU (api process) | **1.09 cores** |
| Peak memory (RSS / heap used) | 332 MB / 195 MB |
| Peak event-loop lag p99 | **125 ms** |

**Idempotency, checked in MongoDB:** 35,752 analyses for 35,752 unique deliveries. The 8,852
re-sent deliveries created no analysis and no job.

## 3. Queue and worker

| Metric | Value |
|---|---|
| Analysis jobs queued | 35,752, one per unique delivery |
| Peak `faultline_queue_depth{queue="analysis",state="waiting"}` | **35,017** |
| Jobs finished during the window | 1,450, all `failed_final` |
| Why they failed | `could not create installation token (404)`: the fake GitHub App |
| Peak job throughput | 4.4 jobs/s (concurrency 3) |
| Job duration p50 / p95 | 0.51 s / 0.97 s (time to reach the GitHub step and fail) |
| Worker peak CPU / RSS / event-loop lag p99 | 0.12 cores / 149 MB / 21 ms |
| Waiting when stopped | 34,315 |

The worker was stopped at 10:22 so it would not keep sending requests with the fake App to
api.github.com (about 1,450 had gone out, each answered 404).

## 4. Redis

| Metric | Value |
|---|---|
| Peak memory | 43 MB, holding ~35,000 queued jobs |
| Peak commands | **4,033/s** |
| Connected clients (max) | 5 |
| Keys at the end | 35,770 |

## 5. Analyzer, LLM and fixes

No analysis reached the analyzer, because jobs failed at the GitHub step. So
`faultline_stage_duration_seconds`, `faultline_llm_requests_total`, `faultline_llm_cost_usd_total`
and `faultline_fixes_total` stayed empty, and their dashboard panels show "No data".

The historical eval did exercise the analyzer's static stages, run separately in the analyzer
image: 25 analyses of real Express commits at **5.8 s average** (p95 6.9 s), with Semgrep the
slowest stage (~5.8 s).

## 6. Alerts

| Alert | Rule | Result |
|---|---|---|
| `QueueBacklog` | > 50 waiting jobs for 5 min | pending 10:16:08, **firing 10:21:20**, as designed |
| `JobFailures` | > 5 jobs failed for good in 15 min | **firing** from 10:16:23 (correct: every job failed) |
| `ServiceDown` | target down 2 min | inactive (all up) |
| `LLMErrorRate` | > 10 % LLM errors for 5 min | inactive (no LLM traffic) |

All 4 rules report `health: ok`. Alerts are visible in Prometheus and Grafana; no notification
channel (email or Slack) is configured.

## 7. Dashboard

Grafana loaded the provisioned **Faultline overview** dashboard with live data:
- services up
- webhooks/min
- queue depth climbing to 35 K
- job duration
- jobs finished/min
- API error rate (0 %)
- risk score distribution

It refused anonymous access in its normal configuration. One bug found and fixed during
testing: the API error-rate panel showed "No data" instead of 0 % when there were no 5xx
responses.

## 8. What this means

1. **Webhook intake holds up:** about 370–400 signed webhooks/s from one API container, p95
   under 0.5 s, no errors, exact idempotency. GitHub sends far fewer than that, even for a busy
   organization.
2. **The API is CPU-bound at that rate:** about 1 core, and event-loop lag peaked at 125 ms.
   Past ~400/s, add API replicas behind the tunnel; the API holds no state, since dedupe is in
   MongoDB and BullMQ.
3. **The worker sets real capacity.** A real analysis takes 6–50 s, and the worker runs 3 at a
   time, so one worker handles roughly 4–30 PRs a minute. A burst bigger than that queues up,
   and `QueueBacklog` says so after 5 minutes. Add workers if the alert fires in production.
4. **Redis is not the bottleneck:** 43 MB for 35 K jobs, 4 K commands/s.
5. **Not measured here:** LLM latency, cost and errors, and fix success rate. These need a real
   GitHub App and Gemini key, so they come from the production deployment.
