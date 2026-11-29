# @mt/mcp

← [Architecture](../guiding/architecture.md)

Path: `packages/mcp/`

MCP (Model Context Protocol) server over **stdio only** — no HTTP. Wraps `@mt/core` and `@mt/cli` functionality, exposing pipeline and run operations to MCP clients (e.g. Claude Desktop, VS Code Copilot, Cursor).

## Transport

Pure stdio JSON-RPC. No HTTP, no WebSocket. Launched as a subprocess by the MCP host:

```bash
mt mcp           # via CLI (lazy-imports @mt/mcp/server)
# or directly:
node packages/mcp/dist/server.js
```

`pipelines.run` and `tools.invoke` import project pipeline modules, so a `filter://` name declared in
`mt.json` resolves through the `GlobalContext` each run loads (`loadGlobalContext(projectRoot)`), at
step initialization rather than at import time. `mt mcp` supplies the builtin `@mt/filters` set through
the CLI entry point; an embedding that calls `startMcpServer` directly must `import '@mt/filters'` for
`kind: "builtin"` bindings.

## Exposed MCP Methods

Implemented in `src/handlers.ts`:

| Method | Description |
|---|---|
| `initialize` | MCP handshake; returns server capabilities |
| `tools/list` | Lists all available tools |
| `tools/call` | Invokes a named tool with arguments |
| `resources/list` | Lists readable resources: `mt://pipeline/<path>` per declared pipeline and `mt://run/<runId>` per run under `.mt/runs` |
| `resources/read` | Reads a resource by URI: pipeline source (`text/plain`) or run `state.json` (`application/json`) |

### Tool Surface (via `tools/call`)

| Tool name | Arguments | Description | Status |
|---|---|---|---|
| `pipelines.list` | — | List discovered pipeline files | Done |
| `pipelines.run` | `{ file, args? }` | Start a pipeline run | Done |
| `runs.list` | — | List all runs with status | Done |
| `runs.inspect` | `{ runId }` | Full checkpoint tree + metadata | Done |
| `runs.pause` | `{ runId }` | Pause a running pipeline | Deferred |
| `runs.resume` | `{ runId }` | Resume a paused run | Deferred |
| `tools.invoke` | `{ toolName, envelope }` | Invoke a processing tool directly | Done |
| `book.read` | `{ path, content? }` | Read a book's frontmatter + chapter index | Done |
| `chapter.read` | `{ path, num, lang? }` | Read a single chapter | Done |
| `agent_init` | `{ mode?, model? }` | Create the mt agent session for this project (`book` mode by default) | Done |
| `agent_prompt` | `{ prompt }` | Run one agent turn → `{ text, tools[] }` | Done |

The implemented tools live in a single `TOOLS` registry in `src/handlers.ts`: `tools/list`
returns its descriptors, `tools/call` dispatches through it. Unknown tool names and invalid
arguments answer with `{ content: [{ type: 'text', text: '…' }], isError: true }` — a failed
call is never a JSON-RPC error.

Tool semantics:

- `pipelines.list` — reads `mt.json` through `discoverPipelines()`; every entry carries `file`
  (path relative to the project root), `declared` (the raw `mt.json` entry) and `path` (absolute).
- `pipelines.run` — `file` is resolved inside the project root: absolute paths and `..` segments
  are rejected. The module is loaded with `importPipelineModule()`, the run is started with the
  core `Runner` in the background, and the response returns `{ runId }` as soon as the Runner
  minted it — the caller never waits for the pipeline to finish. `args` is optional and is handed
  to a pipeline module whose default export is a factory function; a module exporting a ready
  pipeline ignores it.
- `runs.list` — reads `.mt/runs/*/state.json` through `Store`; each entry carries `runId`,
  `status`, `startedAt`, `updatedAt` and `pipelineId`.
- `runs.inspect` — returns the run's `state.json` as stored: the full checkpoint tree plus the
  run metadata. `runId` must be a single directory name (no path separators, no `..`).
- `tools.invoke` — resolves `toolName` in two passes: tool steps of the pipelines declared in
  `mt.json` (the same scan as `mt tool`, ambiguity is an error), then the optional
  `@mt/tools` exports loaded with a dynamic import. A missing `@mt/tools` is a note in the
  error text, never a crash. `envelope` is a partial Exchange (`item` required; `id`, `meta`,
  `variables` optional) normalized with `toExchange`; a malformed envelope is rejected before the
  tool runs. The tool runs with the same minimal standalone context (`mcp-<uuid>` run,
  `standalone` checkpoint, stderr logger) as `mt tool`. Stdout stays pure JSON-RPC — the handler
  never writes to it, so every log line goes to stderr. The output Exchange is serialized as
  pretty-printed JSON in the response text; an unknown/ambiguous tool, an invalid envelope or a
  tool failure becomes `{ content: [{ type: 'text', text }], isError: true }`, never a JSON-RPC
  error.
- `book.read` / `chapter.read` — both call the **same core resolver** (`readBookContent` /
  `readChapterContent` from `@mt/core`, `src/project-content.ts`) that `resources/read` uses, so a
  URI and a tool call always answer with the same content. `path` is a project-relative book
  directory (or a `book.md`); absolute paths and `..` are rejected. The resolver finds the artifact
  `book://` writes (`<path>/book.md`, falling back to `<path>/book/book.md`) and the chapter corpus
  next to it (`<path>/chapters`, `<path>/../chapters`, `<root>/chapters`, then a flat `<path>`),
  applying the `chapter://` naming rules (`chapter7.md`, `chapter-1.en.md`) with the `# Chapter N`
  heading as fallback only when no file name carries a number. `book.read` returns
  `{ path, title, assembled, frontmatter, chapters[] }` (`content: true` adds the assembled
  markdown); a directory that holds chapters but no `book.md` — a corpus that was never compiled —
  is still readable: `assembled: false`, empty `frontmatter`, no `content`, and only its own
  `<path>/chapters` and flat `<path>` are scanned, so an unrelated directory cannot resolve to the
  project's `chapters/`. `chapter.read` returns `{ num, title, body, file, lang? }`, `lang`
  narrowing a corpus that holds the same number twice. A missing book/chapter is a descriptive
  `isError` result, never a JSON-RPC error. `resources/read` accepts `mt://book/<path>` and
  `mt://chapter/<path>?num=<n>[&lang=<code>]`; there the same failure is a JSON-RPC error, because
  a resource read has no `isError` channel.
- `agent_init` / `agent_prompt` — the mt agent runtime over MCP. `agent_init` drops any cached
  runtime for the project root and creates a fresh one (`mode` `book` by default, `model`
  overrides the vault entry model); it answers `{ project, mode, model?, ready: true }`.
  `agent_prompt` runs one turn and answers `{ text, tools: [{ name, ok, output }] }` — the
  assistant text plus the trace of the finished tool calls; a failed turn adds `error`. Without a
  prior `agent_init` the first `agent_prompt` creates a `book`-mode runtime. `book` mode runs the
  mt tools only (`noTools: 'builtin'`), `assist` mode also gives Pi its built-in `bash`/`read`
  tools, which touch the host filesystem.

### Resources (via `resources/read`)

| URI shape | Returns | MIME |
|---|---|---|
| `mt://pipeline/<root-relative path>` | The pipeline module's source text | `text/plain` |
| `mt://run/<runId>` | The run's `.mt/runs/<runId>/state.json` verbatim | `application/json` |
| `mt://book/<path>` | Book frontmatter + chapter index (see above) | `application/json` |
| `mt://chapter/<path>?num=<n>[&lang=<code>]` | One chapter (see above) | `application/json` |

`resources/list` emits pipeline URIs with a **root-relative** tail (never an absolute path) and one
`mt://run/<runId>` per run directory that holds a readable `state.json`. Reads resolve the URI tail
inside the project root: an absolute path or a `..` segment is rejected before any file is opened,
and a run id must be a single directory name. Any failure — missing file, unknown run, denied
path — is a JSON-RPC error, because a resource read has no `isError` channel.

The project root of the server is `MT_PROJECT_ROOT`, falling back to the current working
directory.

## Key Files

```text
packages/mcp/src/
├── server.ts      # startMcpServer(): reads stdin, dispatches to handlers, writes stdout
│                  # handleRequest(): JSON-RPC message router
│                  # writeResponse(): serialises JSON-RPC response to stdout
├── handlers.ts    # handleInitialize, handleToolsList, handleToolsCall,
│                  # handleResourcesList, handleResourcesRead
└── handlers/
    ├── registry.ts  # TOOLS: the tool descriptors + handlers tools/list and tools/call use
    ├── agent.ts     # agent_init / agent_prompt: the mt agent runtime over MCP
    ├── invoke.ts    # tools.invoke
    ├── pipelines.ts # pipelines.list / pipelines.run
    ├── runs.ts      # runs.list / runs.inspect
    ├── resources.ts # resources/list, resources/read
    ├── lifecycle.ts # run lifecycle helpers
    ├── types.ts     # ToolEntry, handler signatures
    └── util.ts      # argument readers
```

### `server.ts`

```typescript
// Reads line-delimited JSON from stdin
// Dispatches to handler by method name
// Writes JSON response to stdout
// No network I/O
```

### `handlers.ts`

Each handler receives the parsed JSON-RPC params and returns a JSON-serialisable result. Handlers call `@mt/core` APIs directly — they do not shell out to `mt` CLI.

## Tests

```text
packages/mcp/tests/
├── server.arch.test.ts    # Arch: server exports, stdio wiring
├── methods.arch.test.ts   # Arch: all MCP methods implemented
├── layers.arch.test.ts    # Arch: @mt/mcp imports only @mt/core and @mt/plugins
├── secret-backends.test.ts # Arch: the server entry registers the vlt:/keepass: resolvers
├── server.test.ts         # Behaviour: JSON-RPC over a stream
├── handlers.test.ts       # Behaviour: method dispatch
├── tools.test.ts          # Behaviour: tool surface, dispatch, run state
├── tools.invoke.test.ts   # Behaviour: tools.invoke
├── tools.invoke-unavailable.test.ts
├── book-read.test.ts      # Behaviour: book.read / chapter.read + book/chapter resources
├── resources.test.ts      # Behaviour: resources/list + pipeline/run resources/read
├── agent.test.ts          # Behaviour: agent_init / agent_prompt
└── background-run-drain.test.ts
```

## Dependency Rule

`@mt/mcp` imports from `@mt/core` and `@mt/plugins` (and optionally `@mt/cli` for pipeline loading
utilities). `src/server.ts` imports `@mt/plugins` so a vault `vlt:` / `keepass:` ref resolves in this
process too ([plugins.md](plugins.md)). It does not import from `@mt/webui`, `@mt/router`, or
`@mt/waypoint` directly.
