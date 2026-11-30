# T379 — webui: Vault screen

## Keywords

Keywords: webui, sidebar, registry, stub follow-up

## Goal

Replace the Vault stub (T379) with a read-only secret inventory: backends (`vlt:`, `keepass:`, `embed:`), key names and presence, never values.

## Time

Planned: 45m
Estimated: 17m12s

## Steps

- [ ] Extend `/api/info` or add `GET /api/secrets` with masked backend metadata.
- [ ] Render backend cards and key presence, with a warning when a backend is disabled by env.
- [ ] Link each entry to the `mt.json` path that references it.

## Done when

- The screen lists backends and key names without exposing any secret value.
<!-- provenance: row=bfce24d2c4bb -->
