# Historical eval: `axios/axios`

Run 2026-12-12 10:22 UTC · analyzer mode: **static tools only** · 3000 commits scanned

| Commits evaluated | Bugs flagged | Flag rate | Precision proxy | Avg time | p95 time |
|---|---|---|---|---|---|
| 25 | 0 | 0% | 0% (0/596) | 8.5 s | 17.9 s |

Flag rate: bug-introducing commits where a finding overlapped the lines the later fix changed. Precision proxy: findings on those lines / all findings on the introducing commits.

Skipped fix commits: no source lines changed: 2, same introducing commit: 9.

| Fix commit | Introduced by | File | Flagged | Findings | Time |
|---|---|---|---|---|---|
| `26fd9fd` fix(fetch): send native FormData as multipart/form-data in Node.js (#1 | `62f6281` | `lib/adapters/fetch.js` | — | 0 | 5.2 s |
| `2df7452` fix: send a Blob or File body's type as Content-Type in the fetch and  | `ab77a40` | `lib/core/dispatchRequest.js` | — | 23 | 8.0 s |
| `7c281d8` fix: port recent v0.x fixes to v1.x (#11517) | `e943f6c` | `rollup.config.js` | — | 0 | 5.8 s |
| `c0d4c90` fix(http): reject negative timeouts instead of crashing the process (# | `ef3711d` | `lib/adapters/http.js` | — | 390 | 11.8 s |
| `85ffbaf` fix(fetch): cancel ReadableStream body after response stream capabilit | `7a8bea2` | `lib/adapters/fetch.js` | — | 0 | 4.5 s |
| `530adb0` fix(core): reject nullish url in getUri like dispatched requests (#114 | `bd3401f` | `lib/core/dispatchRequest.js` | — | 0 | 5.3 s |
| `b628e2f` fix(headers): register the Content-Encoding shortcuts and declare the  | `c44d2f2` | `index.d.ts` | — | 0 | 4.5 s |
| `6f5950a` fix(types): accept config in getAdapter (#11404) | `c7a76dd` | `index.d.ts` | — | 0 | 4.8 s |
| `4417c7e` fix(core): measure response duration with performance.now() (#11411) | `e5195ec` | `lib/core/dispatchRequest.js` | — | 0 | 5.1 s |
| `8d415e6` fix(headers): bind matcher callbacks to the headers instance (#11216) | `bdf493c` | `lib/core/AxiosHeaders.js` | — | 156 | 9.0 s |
| `b16dd77` fix(xhr): remove progress event listeners on request completion (#1122 | `e3c76fc` | `lib/adapters/xhr.js` | — | 2 | 8.3 s |
| `43968f2` fix(http2): stop reusing sessions after GOAWAY (#11210) | `315ec44` | `lib/helpers/Http2Sessions.js` | — | 0 | 5.9 s |
| `b0842e8` fix(xhr): avoid main-thread jank from cookie reads (#11166) | `f4a334e` | `lib/adapters/xhr.js` | — | 1 | 5.2 s |
| `ac90a5f` fix(http): apply https.globalAgent TLS options to proxy tunnels (#1117 | `3dec28f` | `lib/adapters/http.js` | — | 0 | 17.2 s |
| `fe2fbf8` fix(AxiosError): inline the wrapped error stack for cause-unaware tool | `c4303ee` | `lib/core/Axios.js` | — | 0 | 4.7 s |
| `a07c81a` fix(interceptors): restore numeric-string interceptor IDs (#11139) | `712e023` | `lib/core/InterceptorManager.js` | — | 0 | 5.2 s |
| `2b169bb` fix(http): decode percent-encoded Base64 data URLs (#11294) | `05acca2` | `lib/helpers/estimateDataURLDecodedBytes.js` | — | 0 | 17.7 s |
| `28e9b84` fix: normalize parsed protocols to lowercase (#11163) | `6576f57` | `lib/helpers/estimateDataURLDecodedBytes.js` | — | 0 | 4.7 s |
| `6576f57` fix(fromDataURI): accept case-insensitive base64 tokens (#11138) | `2498c23` | `lib/helpers/estimateDataURLDecodedBytes.js` | — | 5 | 7.0 s |
| `c4303ee` fix(core): preserve short reconstructed request stacks (#11132) | `3631854` | `lib/core/Axios.js` | — | 0 | 12.4 s |
| `2498c23` fix: align request handling across runtimes (v1.x) (#11242) | `32fc489` | `lib/adapters/http.js` | — | 0 | 17.9 s |
| `fbe2e82` fix(types): expose the response default marker type (#11125) | `3077e62` | `index.d.ts` | — | 0 | 4.7 s |
| `f8df2e2` fix(fetch): apply the default cache mode only where the runtime accept | `d19040b` | `lib/adapters/fetch.js` | — | 3 | 18.6 s |
| `e8147e6` fix(http): stop per-socket error listener from retaining the installin | `4709a48` | `lib/adapters/http.js` | — | 3 | 14.4 s |
| `712e023` fix(interceptors): trim trailing ejected handlers (#11087) | `9e3830c` | `lib/helpers/InterceptorManager.js` | — | 13 | 4.5 s |
