# T418 — core: load vault refs leniently so one missing secret does not block every run

## Keywords

Keywords: core, vault, config, secrets, embed, run-start

## Goal

A project whose vault names a secret that cannot be resolved today fails `loadGlobalContext`,
so every run, graph start and webui action returns 500 even when the pipeline never touches that
secret. Load the vault leniently: keep the raw secret ref for the failed entry, collect the error,
and let the run proceed. Strict loading remains available for commands that validate the vault.

## Time

Planned: 2h
Estimated: -

## Steps

- [ ] `LoadVaultOptions.onResolveError?: (name, error) => void`; when set, catch per-entry
      resolution failures, call it, and leave the ref untouched instead of throwing.
- [ ] `loadGlobalContext` uses the lenient mode and reports entries via a warning log line
      (no secret values in the message).
- [ ] Keep `mt vault` / explicit validation paths strict.
- [ ] Tests: missing embed store no longer throws for an unrelated entry; the raw ref survives;
      strict mode still throws; an entry that is actually used fails with a clear message.
- [ ] Update `docs/steering/tech.md` vault note and `docs/SKILL.md` if the behaviour is user-visible.

## Done when

- A non-LLM pipeline starts in a project with one broken vault entry; a tool that uses that entry
  fails at call time with an actionable error, never a green toast.
