# T412 — webui: Lab tool arena (stub)

## Keywords

Keywords: webui, sidebar, lab, tools, arena, experiments

## Goal

A sidebar "Lab" screen where a user can try one tool in isolation with different inputs and
settings, compare runs, and see the resulting exchange. This task lands the navigation rail entry,
the stub screen and the data model; execution lands in a follow-up through `mt tools call`.

## Time

Planned: 2h
Estimated: -

## Steps

- [ ] Sidebar rail: separator + `sidebar-lab` entry before Tools.
- [ ] Stub panel: tool search, sample tool list, short description of the arena.
- [ ] Route/view name `lab` in the shell and the `/api/ui/settings` allowlist.
- [ ] Execution path (follow-up): run a tool through the CLI tool-call command with args/JSON input,
      keep the last N experiments in memory, show input/output diffs.
- [ ] Document the CLI contract in `docs/steering/cli.md` when execution lands.

## Done when

- `/mt/#/lab` renders the stub with search and the sidebar rail shows Lab before Tools.
