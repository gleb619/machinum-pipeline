# Offline app shell (T400)

`pnpm --filter @mt/components build` writes `dist/sw.js` after the bundle (Vite plugin
`mt:offline-shell` in `packages/components/vite.config.ts`). The build reads `.vite/manifest.json`
plus every emitted `assets/*` file, so the precache list covers `index.html`, the hashed entry
JS/CSS, fonts (`codicon-*.ttf`) and the Monaco `editor|ts|css|html|json.worker-*.js` chunks. The
template lives in `packages/components/sw/service-worker.js`; `src/lib/sw-build.ts` fills it and versions
the cache as `mt-shell-<12-hex build hash>`.

Every precached URL is resolved against the worker's own directory, so the same build serves at `/`
(the single-file binary) and at `/mt/` (gateway), and the cache keys carry that base. Vite's
`experimental.renderBuiltUrl` keeps JS worker and CSS font URLs relative to their chunk/stylesheet
(the HTML entry still uses root-absolute `/assets/`, which the gateway prefixes), so a Monaco
worker request stays under `/mt/` instead of escaping to `/assets/`. `activate`
deletes older `mt-shell-*` caches. `main.ts` registers `<base>sw.js` in production only
(`registerAppShell`), with scope `/`; the h3 UI handler sends `Service-Worker-Allowed: /` so the
worker also sees root `/api/*` GETs. `index.html` and `sw.js` are `Cache-Control: no-cache`,
`/assets/*` is immutable.

Static and navigation requests under the base are cache-first (deep SPA links fall back to the
cached `index.html`); API GETs are network-first with a cached fallback, and SSE/long-poll/
`stream=true` endpoints are never stored. `src/lib/service-worker.test.ts` runs the generated worker
against a fake Cache Storage with the network switched off (shell, worker chunk and last good API
list).
