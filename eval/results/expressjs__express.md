# Historical eval: `expressjs/express`

Run 2026-12-12 10:13 UTC · analyzer mode: **static tools only** · 3000 commits scanned

| Commits evaluated | Bugs flagged | Flag rate | Precision proxy | Avg time | p95 time |
|---|---|---|---|---|---|
| 25 | 2 | 8% | 1% (2/144) | 5.8 s | 6.9 s |

Flag rate: bug-introducing commits where a finding overlapped the lines the later fix changed. Precision proxy: findings on those lines / all findings on the introducing commits.

Skipped fix commits: introduced by a root or merge commit: 1, no source lines changed: 21, same introducing commit: 5.

| Fix commit | Introduced by | File | Flagged | Findings | Time |
|---|---|---|---|---|---|
| `9a34acf` fix(res.send): preserve ETag generation with Transfer-Encoding (#7459) | `18e5985` | `lib/response.js` | — | 2 | 7.1 s |
| `18e5985` fix(res.send): add Content-Length header only if Transfer-Encoding is  | `c21226a` | `lib/response.js` | — | 19 | 5.4 s |
| `6cd404e` fix: enhance req.acceptsCharsets method (#6088) | `cec0c06` | `lib/request.js` | — | 1 | 5.5 s |
| `4111359` fix(refactor): prefix built-in node module imports | `667ed6f` | `lib/proto.js` | — | 12 | 5.2 s |
| `c70197a` fix(buffer): use node:buffer instead of safe-buffer (#6071) | `12c3712` | `lib/response.js` | — | 0 | 5.6 s |
| `54271f6` fix: don't render redirect values in anchor href | `980d881` | `lib/response.js` | — | 0 | 5.2 s |
| `0b74695` Improved fix for open redirect allow list bypass | `0867302` | `lib/response.js` | ✅ no-unused-vars | 3 | 6.5 s |
| `a003cfa` Allow passing non-strings to res.location with new encoding handling c | `bb53b20` | `lib/response.js` | — | 0 | 5.8 s |
| `74beeac` Fix routing requests without method | `9302acc` | `lib/router/route.js` | — | 1 | 6.0 s |
| `7ec5dd2` Fix regression routing a large stack in a single route | `f41d09a` | `lib/router/route.js` | — | 46 | 5.2 s |
| `631ada0` Fix hanging on large stack of sync routes | `76e8bfa` | `lib/router/index.js` | — | 0 | 5.0 s |
| `f275e87` Fix handling of undefined when "json escape" is enabled | `7154014` | `lib/response.js` | — | 6 | 6.0 s |
| `9dd0e7a` Fix handling of undefined in res.jsonp | `b2382a7` | `lib/response.js` | — | 2 | 5.5 s |
| `a1dbb11` Fix res.jsonp(obj, status) deprecation message | `a6caa26` | `lib/response.js` | — | 24 | 5.4 s |
| `3d10279` Fix issue where "Request aborted" may be logged in res.sendfile | `4b26bbd` | `lib/response.js` | — | 4 | 6.3 s |
| `f3fa758` Fix JSDoc for Router constructor | `c0c1975` | `lib/router/index.js` | — | 0 | 5.4 s |
| `b7817ab` Fix TypeError in res.send when given Buffer and ETag header set | `48940e6` | `lib/response.js` | — | 0 | 6.1 s |
| `2e1284b` Fix Windows absolute path check using forward slashes | `b69b760` | `lib/utils.js` | — | 0 | 6.4 s |
| `e5ec966` Fix param definition is jsdoc for app.render | `294bc8c` | `lib/application.js` | — | 0 | 5.6 s |
| `11a77a3` Fix inner numeric indices incorrectly altering parent req.params | `fd35351` | `lib/router/index.js` | — | 15 | 6.1 s |
| `3b3e1fc` Fix hiding platform issues with decodeURIComponent | `10618ce` | `lib/router/layer.js` | ✅ no-unused-vars | 1 | 4.8 s |
| `8da51e3` Fix issue where next('route') in app.param would incorrectly skip valu | `6775658` | `lib/router/index.js` | — | 4 | 6.7 s |
| `7e0afa8` Fix regression where "Request aborted" is logged using res.sendFile | `b326ae8` | `lib/response.js` | — | 4 | 6.9 s |
| `dbc61fc` Fix wrong code on aborted connections from res.sendFile | `5312a99` | `lib/response.js` | — | 0 | 4.9 s |
| `31cb541` Fix constructing application with non-configurable prototype propertie | `718e68f` | `lib/express.js` | — | 0 | 5.9 s |
