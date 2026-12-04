# T273 — Webview bundle packaging + arch tests (CSP, no CDN, no @mt imports)

## Keywords

Keywords: packages/vscode/tests/package.arch.test.ts, vsce package, dist-webview, media

## Goal

Copy dist-webview into media at package time; arch tests guard CSP, no remote assets, no runtime @mt imports

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: 24m28s

## Steps

- [ ] Build script: copy packages/components/dist-webview to packages/vscode/media before vsce package
- [ ] Extend package.arch.test.ts: CSP nonce present, no http(s) URLs in media html, no runtime @mt/* imports in src
- [ ] Update docs/steering/extensions.md Build section

## Done when

- `pnpm --filter=mt-vscode test` green; `vsce package` includes media/
<!-- provenance: row=ff080e144014 -->
