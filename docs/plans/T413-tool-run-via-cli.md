# T413 — flow: run a single tool node through the CLI tool-call path

## Keywords

Keywords: webui, graph, flow, tools, cli, tools-call, run

## Goal

`Run` on a tool node must execute that tool in isolation (same code path as `mt tools call`), not
start the whole pipeline. The result exchange is shown in the run drawer and can be saved as a run
tab with the tool input/output.

## Time

Planned: 3h
Estimated: -

## Steps

- [ ] Design the API boundary: `POST /api/tools/:name/call` (local only) or reuse `mt tools call`
      through the CLI bridge; keep `@mt/webui -> @mt/core` import layers intact.
- [ ] Map graph node metadata (`tool name`, declared `args`, version) to the call request.
- [ ] Return `{ exchange, logs, durationMs }`; surface validation errors inline, never as success.
- [ ] UI: tool node Run uses this path; pipeline-level Run keeps `POST /api/runs/start`.
- [ ] Tests: route validation, tool not found, args/JSON input, UI wiring; steering update.

## Done when

- Running a tool node does not execute upstream pipeline steps and shows the isolated result.
