# @mt/waypoint

← [Architecture](../guiding/architecture.md)

Path: `packages/waypoint/`

**Package ownership (hard rule).** All Source/Target/URI-scheme implementations live only here, in
`packages/waypoint/src`: `defineSource`/`defineTarget`/`defineWaypoint` factories and
`registerSource`/`registerTarget` calls. Samples may alias an existing factory but must not define a reusable
scheme elsewhere. Enforced by `pnpm lint:ownership` (`scripts/package-ownership.test.ts`).

Source and Target implementations for the URI registry. Import as a **side-effect** to register all schemes:

```typescript
import '@mt/waypoint'
```

This registers: `jsonl://`, `md://`, `hs://` / `http://` (source) and `http://` / `https://` (target), `chapter://`, `schema-doc://`, `git://`, `range://`, `void://`, `mem://` (alias of `ephemeral://`), `console://`, `review://`, `events://`, `emit://`.

Every scheme factory carries the same annotation triple as a tool — `waypoint()` + `useCase()` +
`category()`; see [reference → Annotations](waypoint/reference.md#annotations).

There is deliberately **no `json://` target** (T423 open question): the search-index tool
(`build-search-index`, [tools/implemented.md](tools/implemented.md)) writes its versioned JSON file
through `@mt/core`'s `atomicWriteFile`/`ensureParentDir`, exactly like `statFreq`/`write-stats`.
Adding a target for a single writer would widen the public URI surface without buying anything.

## Sections

- [reference](waypoint/reference.md) — URI scheme reference, annotations, source/target shape, atomicity
- [implementations](waypoint/implementations.md) — key implementation details (jsonl, http, md, book, …)
- [git](waypoint/git.md) — `git://` worktree vs in-place modes, scoped commit, `?onNoGit=`, slot holes
- [aliases](waypoint/aliases.md) — `md://` dir mode, adding a scheme, URI/scheme aliases, tests
- [wp-index](waypoint/wp-index.md) — WP index (scheme catalogue), structure ladder, `defineWaypoint`

## Constants

Static module-level values live in [`src/constants.ts`](structure.md#per-package-constantsts).
`LIFECYCLE_TYPES` is shared by `emit.ts` and `events.ts`; `MIRRORED_LIFECYCLE_TYPES` remains a
separate narrower set in `http-server.ts`.
