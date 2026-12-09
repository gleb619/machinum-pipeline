# Docs layout

Two audiences, two doc sets:

| Dir | Audience | Purpose |
|---|---|---|
| [steering/](steering/) | **Coding agents** | Development docs — read the relevant steering file *before editing* a package (API contracts, conventions, invariants, test rules). Concise, prescriptive, maintained alongside code. |
| [guiding/](guiding/) | **Humans** | Project explanation — what machinum-pipeline is, how it works, how to install/run/extend it (architecture, use cases, tools catalogue, samples, vault, onboarding, lifecycle). Descriptive, readable top to bottom. |

Also here: [SKILL.md](SKILL.md) — the agent skill for projects that *use* `mt` (bundled in the binary; `mt skill` prints/installs it). Keep it in sync with big changes (see AGENTS.md hard rules).

Also here: [layout.md](steering/layout.md) — shared UI layout contract for the webui (`packages/components/`) and the TUI: screens, names, button locations, state colours, key bindings. Change both skins together.

Also here: [colors.md](steering/colors.md) — colour/shadow/theme contract: stock Tailwind class names, SCSS-generated values, light default + dark, TUI ANSI and VS Code `--vscode-*` mappings. Open [colors-preview.html](steering/colors-preview.html) for the live visual preview.

Also here: [memory.md](memory.md) — the project **journal**: an ai-memory wiki on `127.0.0.1:49375` (client: `scripts/memory.sh`), holding decisions with the alternative they rejected, traps as symptom → cause → fix, and measured numbers. Read it at the start of a task (`scripts/memory.sh briefing`); write one page at the end. It is isolated from machinum-sft's journal on `:49374`.

Also here: [install.sh](install.sh) — installer (binary / `--docker` / `--from-source`; see [guiding/installation.md](guiding/installation.md)). Repo-root `Dockerfile` + `docker/entrypoint.sh` build the image; `.github/workflows/{ci,release}.yml` run CI and releases.

File-size gate (`pnpm lint:size`, part of `pnpm lint`): hand-written Markdown over 150 lines warns, over 300 fails. Oversized docs are split into a short index page plus focused pages in a same-named directory (e.g. [steering/tools.md](steering/tools.md) → [steering/tools/](steering/tools/)). Excluded: `docs/SKILL.md` (single-file install payload), `docs/kanban.md` (machine-mutated), `docs/ideas/`, `docs/plans/`, `docs/features/`, `docs/superpowers/`, `*.ignore.md`.

Everything else in this directory:

- Flow docs (repo root): [kanban.md](kanban.md) (task board), [kanban-loop.md](kanban-loop.md), [kanban-compose.md](kanban-compose.md), [kanban-feeder-loop.md](kanban-feeder-loop.md) (automated loops), [change-workflow.md](change-workflow.md) (worktree → branch → gates → FF-merge lifecycle), [roadmap.md](roadmap.md) (book-processing pipeline roadmap for `samples/sample2-practical`: pipeline steps mapped to `at` kanban rows, request budget, risks).
- Remote browser translation: [guiding/remote-browser-translate.md](guiding/remote-browser-translate.md) — run one Chrome worker on a remote PC and call it from `browserTranslate` (bin, SSH tunnel, systemd, cache/concurrency, security).
- Remote run: [guiding/remote-run.md](guiding/remote-run.md) — `mt run --remote` / `mt resume --remote` over the T203 sync API and T204 run API (push, SSE, artifact pull, pause, trust model).
- Scored candidates: [guiding/scored-experiment.md](guiding/scored-experiment.md) — two-candidate profile for `samples/sample2-practical`, request budget, and the single-GPU ollama caveat.
- Model preparation: [guiding/sft-model.md](guiding/sft-model.md) — the LLM protocol the engine speaks (plain/xml/properties modes, per-family reply shapes), text-only target model profile, KV/VRAM math at 128 K, SFT dataset construction from this repo's prompt logs, and the cost comparison in §11.
- [plans/](plans/) — design/plan documents per task.
- [features/](features/), [ideas/](ideas/), [locks/](locks/), [superpowers/](superpowers/) — incubation and scratch space.

Rule of thumb: agent about to change code → `steering/`; human asking "how does this project work?" → `guiding/`.
