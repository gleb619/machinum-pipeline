# Tools — catalogue and aliases

> Part of [the tools steering doc](../tools.md).

## Tool Catalogue

Every exported tool carries sealed runtime annotations in its `defineTool({ annotations: [...] })`
config: `tool('TL...', { name, description, refs: ['UC...'] })` plus `useCase('UC...')`. Composable
tools (built from slots) are wrapped with `annotate(...)` instead. `tool` IDs are unique across
`@mt/tools`; aliased exports share one annotation. Read them with
`annotationOf(value, 'tool')` / `annotationsOf(value)`, or list the registry with
`pnpm annotations --kind tool`. UC refs index [../guiding/uc.md](../../guiding/uc.md).

**Categories.** Every exported tool also carries exactly one
`category(['...'])` annotation (multiple names allowed) next to `tool(...)`. The canonical
names live in `packages/tools/src/annotation-categories.ts` (`TOOL_CATEGORIES`):

| Category | Meaning |
|---|---|
| `validator` | Checks structure/content and reports issues (lint, proofread, typo, parity) |
| `normalizer` | Cleans/normalizes text without changing its meaning |
| `formatter` | Renders or converts text/markdown shape (format, unwrap, strip frontmatter) |
| `translator` | Translates chapters, titles, paragraphs, or dictionaries |
| `extractor` | Extracts structured data (schema, entities, glossary, summary, outline) |
| `statistics` | Counts tokens/words and builds frequency/dictionary reports |
| `splitter` | Splits text/chapters/chunks/series into smaller units |
| `serializer` | Builds and emits documents (chapter docs, schema docs) |
| `llm` | Talks to an LLM backend or gates/picks one (OpenRouter, Ollama, gate) |
| `analyzer` | Analyses tool output and produces reports/metrics |
| `stub` | Test/stub implementation of a slot or tool |
| `pipeline` | Orchestration helper that wires other tools together |
| `git` | Stages, resets and commits repository changes |

Categories are a dev marker only: grep `category([` or run
`pnpm annotations --kind category`. They carry no runtime behaviour, and `annotations` is
optional — user-defined tools can omit it entirely.

## Tool aliases (programmatic)

A tool alias is a second name for an already-built `Tool` instance — no wrapper logic, no new
implementation. The builders live in `@mt/core` (`packages/core/src/tool-aliases.ts`):

```ts
import { defineToolAlias, resolveToolAlias, listToolAliases } from '@mt/core'

const short = defineToolAlias('short-name')
  .to(someTool)                 // Tool instance, or another registered alias name (string)
  .describe('Catalogue text')   // optional
  .register()                   // returns a Tool facade: same invoke/flags/args, name = alias

resolveToolAlias('short-name')  // facade; throws listing known aliases when unknown
listToolAliases()               // [{ alias, target, description? }]
```

- Alias names match `/^[A-Za-z0-9][A-Za-z0-9._-]*$/`.
- Re-registering the same alias with the same target is a no-op; a different target is a hard
  definition-time error.
- The facade copies the target's annotations — the shared `TL###` annotation object (no new
  ID); `pnpm annotations` scans values, so it shows the alias name as an extra row next to the
  target — and otherwise delegates exactly: `invoke`, `cacheable`, `idempotent` and `args` are
  the target's.
- There is no central tool-name registry: pipelines still pass `Tool` instances to `.use()`.
  Aliases exist for catalogue/diagnostic names and `resolveToolAlias()` lookups.
- **Built-in aliases are declared only in `packages/tools/src/builtin-aliases.ts`**
  (`BUILTIN_TOOL_ALIASES`), which `@mt/tools` imports for its side effect. Add the alias to
  that table and register it with `defineToolAlias()` there — never call `defineToolAlias()`
  inline in another module. Current builtins: `context-shrink` -> the `context-window` tool.
