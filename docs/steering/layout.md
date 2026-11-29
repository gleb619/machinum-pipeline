# UI layout contract (webui + TUI)

Audience: agents/humans building or changing `packages/components/` (Vue webui) or the terminal UI (`packages/tui/`).
Rule: both UIs are **two skins over one contract**. Same screens, same names, same button positions, same state
colours, same data source (`/api/*` of `mt serve`). A change to one skin updates this file and the other skin in the
same change.

One component library, two hosts: the same Vue components run in the web admin (`packages/webui` serves the
`packages/components` build) and inside the VS Code extension (`packages/vscode`, webview) so pipeline `.ts` files
can be worked on locally in VS Code too. See §11.

Source of truth today: the shipped **Studio** shell — `packages/components/src/App.vue`, its `shell/`,
`views/` and `panes/` (every label in `src/lib/contract.ts`). §1–§9 stay valid inside the new shell; §10
describes the Studio shell itself (statuses per the implementation matrix). Where this file differs from the
code, the code wins — fix this file.

Colour, shadow and theme token values live in [colors.md](colors.md); this contract only says which token applies
where.

## Sections

- [contract](layout/contract.md) — data source, screens, page skeleton, rows, state colours, interaction
- [studio](layout/studio.md) — Studio shell: skeleton, sidebar, toolbar, editor, graph, splitter, status bar
- [workspace](layout/workspace.md) — tabs, accordion, sidebar, deep links, state ownership
- [hosts](layout/hosts.md) — run detail tab, web + VS Code hosts, webview requirements
