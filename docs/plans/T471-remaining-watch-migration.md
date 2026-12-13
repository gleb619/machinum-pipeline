# T471 — refactor(studio): remaining watches — notifications, GraphPane, RunDetail, pragmas

## Keywords


Keywords: NotificationHost.vue, ToastRow.vue, notifications.ts, GraphPane.vue, setRunOverlay, scrollToStep, RunDetailView.vue, TabStrip.vue, PipelineCodeEditor.vue, vue-watch-allow

## Goal

S6–S10 (policy §Migration): drain the remaining watcher sites outside App/EditorPane.
Notifications own their TTL; `GraphPane` gets an imperative overlay API; `RunDetailView` loads on
mount (tab is keyed); `TabStrip` scrolls from `onUpdated`; Monaco/async-handle sites get a pragma.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 2h
Estimated: 31m56s

## Steps

- [ ] S6: move dismissal timers into `lib/notifications.ts` (`push` arms the TTL);
      `NotificationHost` renders only; `ToastRow` receives the remaining TTL/phase as a prop or
      computed value. Delete both watchers.
- [ ] S7: add `// vue-watch-allow: <reason>` to the Monaco `value`/`theme` sync and the async
      editor handle; optionally convert `lenses` to an exposed `setLenses()`.
- [ ] S8: `GraphPane` exposes `reload()`, `setRunOverlay(props)`, `scrollToStep(id)`; parents call
      them from their own handlers; delete the three watchers (deep-walk included).
- [ ] S9: `TabStrip` scrolls the active tab from `onUpdated` with a last-id guard.
- [ ] S10: `RunDetailView` loads/reloads in `onMounted` (tab keyed per run id); delete the
      `runId` watcher that resets ~20 refs.
- [ ] Tests for each surface; `pnpm lint:vue-watch` reports only allowlisted sites.

## Done when

- Notification, GraphPane and RunDetailView watchers are gone; their state is owned by
  `lib/notifications.ts`, an imperative overlay API, and `onMounted` respectively.
- TabStrip scrolls from `onUpdated`; the Monaco and async editor sites carry a
  `// vue-watch-allow:` pragma.
- The affected component/view tests are green; baseline counts for these files are lower and only
  allowlisted pragma sites remain.
<!-- provenance: row=f80a3158410b -->
