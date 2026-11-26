# T443 — dev: Vite HMR must not break behind tunnelstack/Cloudflare

## Keywords

Keywords: vite, hmr, websocket, tunnel, docker

## Goal

Behind tunnelstack (path prefix `/mt/`, no WS upgrade forwarding) the Vite dev client logs
`WebSocket connection to wss://<tunnel>/mt/?token=... failed` and `[vite] failed to connect to websocket`.
These errors are dev-only and harmless. Vite cannot fall back to SSE; the production build (embedded in the bun binary) has no WS.
Add switches so tunnel users can silence them. Keep existing `MT_UI_HMR_PATH` behaviour.

## Time

Planned: 1h
Estimated: 15m

## Steps

- [ ] `packages/components/vite.config.ts`: `MT_UI_HMR=off` => `server.hmr = false`.
- [ ] Support `MT_UI_HMR_CLIENT_PORT` and `MT_UI_HMR_PROTOCOL` (`ws|wss`) mapped to `hmr.clientPort`/`hmr.protocol`; compose with `MT_UI_HMR_PATH`.
- [ ] Extract a pure config factory and unit-test it (off, path only, port+protocol, build command ignores all).
- [ ] Document in `docs/guiding/installation/docker.md` and the steering docs (`docs/steering/tech.md` env table, `webui.md`): why errors appear, that they are dev-only, how to disable.

## Done when

- `MT_UI_HMR=off` yields no HMR WebSocket attempts; the unit test passes; docs updated; `pnpm lint` green.
<!-- provenance: row=3a20718ce8e0 -->
