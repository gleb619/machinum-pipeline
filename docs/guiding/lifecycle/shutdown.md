# Lifecycle — shutdown, timeline, sharp edges

> Part of [the lifecycle guide](../lifecycle.md).

## 10. Phase 10 — SHUTDOWN

Tail of `runCommand()` (after the main try/catch):

1. *(failure only)* `scripts.error` hook — errors swallowed + warned.
2. `scripts.end` hook — **always**, success and failure; error swallowed, never masks the outcome.
3. `scripts.exit` hook — once, right before leaving; error swallowed.
4. `await logger.flush()` — per-run log fully written.
5. `process.exit(1)` if the pipeline failed, otherwise natural exit.

Hook strictness at a glance:

| Hook | Fails the command? | Called from |
|---|---|---|
| `install` | yes | `mt install` |
| `start` | **yes** | `mt run`, before Runner |
| `resume` | no (warn) | `mt resume`, before `runner.resume()` |
| `error` | no (warn) | `mt run` on failure; `mt resume` on failure |
| `stop` | no (warn) | SIGINT path |
| `end` | no (warn) | `mt run`, always |
| `exit` | no (warn) | `mt run`, last |

`mt serve` / `mt router` have their own shutdown (`SIGINT` / `SIGTERM` handlers); they are long-lived
servers, not runs.

---

## 11. Full timeline (one `mt run`)

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant CLI as mt (index.ts / run.ts)
  participant Core as @mt/core
  participant Cfg as mt.json (+imports) / .env
  participant V as Vault (files + vlt/keepass/secrets)
  participant Hook as lifecycle hook Runners
  participant R as Runner
  participant FS as .mt/

  U->>CLI: mt run pipelines/x.ts
  Note over CLI: 1 BOOTSTRAP — dispatch
  CLI->>CLI: import '@mt/waypoint' (register URI schemes)
  CLI->>Core: importPipelineModule(x.ts)  (user top-level code runs)
  Note over CLI: 2 INITIALIZATION
  CLI->>Core: loadGlobalContext(root)
  Core->>Cfg: readMtConfig + deep-merge imports
  Core->>Cfg: loadEnv(secrets.envFile)
  Note over Core: 3 ENVIRONMENT PREPARED
  Core->>Core: resolveRetry / resolveConcurrency / defaults
  Core->>V: loadVault(root, process.env)
  V-->>Core: entries, secret refs resolved (in memory)
  Core-->>CLI: GlobalContext (+ non-enumerable vault)
  Note over CLI: 4 CONTEXT PREPARED
  CLI->>CLI: DuplexLogger
  CLI->>Hook: scripts.start (own Runner/runId)
  CLI->>R: new Runner(pipeline, ctx)
  Note over CLI: 5 CONTEXT LOADED
  CLI->>R: start()
  R->>R: runId, running, RunContext
  R->>FS: state.json
  R->>FS: events.jsonl  ← started
  Note over R: 6 RUN LIFECYCLE → 7 STARTED/READY
  R->>R: buildStream → source → tools → target (vault refs resolved per tool call)
  R->>FS: step-done events, mid-run state.json, dead-letter, cache, logs
  Note over R: 8 WORKING
  R->>FS: state.json (done|failed) + final event
  Note over R: 9 FINISH
  R-->>CLI: RunContext | throw
  CLI->>Hook: scripts.error (on failure), scripts.end, scripts.exit
  CLI->>CLI: logger.flush, exit code
  Note over CLI: 10 SHUTDOWN
```

---

## 12. Known sharp edges

- **Pipeline import runs before context exists** in `mt run` (§3). In `mt resume` the order is reversed
  (`loadGlobalContext` first), so top-level behavior can differ between the two commands.
- **Vault refs are resolved eagerly** at context load: a broken `keepass:`/`vlt:`/`secrets:` entry fails
  *every* command that builds a GlobalContext, even if the pipeline never touches the vault.
- **`mt.json` is re-read** for each lifecycle hook (`readMtConfig` inside `resolveLifecycleScript`), so
  edits between phases are picked up by hooks but not by the already-built `GlobalContext`.
- **Hooks are full Runners** (own `runId`, state, events). They share `GlobalContext`, not `RunContext`.
- **`process.on('SIGINT')` is registered once per `mt run`** and pauses; there is no `SIGTERM` handler in
  `mt run` (only `mt serve` / `mt router`).
- **No `config.evaluated` / `vault.loaded` events exist.** Only the six run events in §8; config and
  vault phases are observable only through logs and thrown errors.
- **`mt explain` imports the module too.** Its top-level code runs, but the command remains
  read-only: it stops before `GlobalContext`, Runner, hooks and `.mt` writes, so it cannot detect
  runtime-only failures.
