# T591 — fix(studio): main runs list deterministic order, live-pagination anchor, and keyboard access

## Keywords

Keywords: RunsView.vue, api/runs, readdir order, pagination, live prepend, aria-live, keyboard, applyLive

## Goal

`/api/runs` returns `readdir` order, and `RunsView` pages that array without sorting. Page 1 is
therefore arbitrary. Live snapshots prepend new runs, so index-based pages shift under the user.
The clamped page ref is not written back, so a shrink-then-regrow jumps to a stale page. Rows are
click-only `<li>` elements, so the list is not keyboard accessible.

Define a deterministic newest-first order, keep the first visible run stable across live updates,
and make the list and pagination keyboard-usable.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 2h
Estimated: 30m

## Steps

- [ ] Add an `orderedRuns` computed: effective timestamp descending, id ascending as tie-break; filter after ordering.
- [ ] Capture the first visible run id before each live merge; after merge, recompute the page that contains it.
- [ ] Assign the clamped page back to `page.value`; dedupe duplicate ids.
- [ ] Make each row a real button or add role/tabindex/Enter/Space handling.
- [ ] Add `aria-live="polite"` to the page indicator and an Escape filter-clear shortcut.
- [ ] Tests: shuffled API input with known timestamps; equal timestamps; live prepend on page 2; shrink then regrow; duplicate id; keyboard open and page announcement.

## Done when

- Page 1 is newest for shuffled API input.
- A new live run does not shift the first row on the current page.
- `scripts/heavy-run.sh pnpm --filter=@mt/components exec vitest run src/views/RunsView.test.ts` exits 0.
- `pnpm lint:vue-watch` and `pnpm --filter=@mt/components run typecheck` exit 0.
<!-- provenance: row=533f799f0835 -->
