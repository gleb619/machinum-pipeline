# T577 — 21-chapter chapters-stage wall on the T576 parser fix

Date: 2026-12-07. Repo: `machinum-pipeline`. HEAD `82983609`. T576 parser fix `9c5e046a`.
Sample: `samples/sample2-practical`. Lane: box ollama `http://borispc3.ai:7869/v1`,
`igorls/gemma-4-12B-it-heretic-GGUF:latest`.

## Preconditions

- Backup before any change: `pnpm run backup -- --label t577-pre` -> rc 0,
  `runs/t577-pre/` written (21 chapters, book, normalized, glossary, names, schema, meta).
- `pgrep -fa 'pipelines/(chapters|translate-chapters)'` was empty before attempt 1 (08:30:43Z)
  and before attempt 2 (08:55:15Z).
- Cache trap handled. Settings outrank env, so `MT_LLM_CACHE=false` alone is ignored.
  `mt.json` line 49 and `mt.local.json` line 10 were set to `"llm.cache": false` for the window.
  The run config also set `llm.tool`, `llm.model`, `llm.baseUrl`, `llm.reasoningEffort`, and
  `translate.body.blockLines` in `mt.local.json`, because the file settings outrank env.
  `llm.use` was cleared, because the old vault ref pins provider `openrouter`.
- Effective config before attempt 1 (node one-liner over `@mt/tools` `readLlmConfig` and
  `readMtConfigSync`): `{"tool":"ollama","model":"igorls/gemma-4-12B-it-heretic-GGUF:latest",
  "baseUrl":"http://borispc3.ai:7869/v1","cache":false,"reasoning":"none","blockLines":6}`.
  Env `MT_TRANSLATE_BLOCK_LINES=4` outranks the `blockLines` setting, and the run log confirms
  `[translate] block=4 conc=3 terms=off`.

## Exact commands

```bash
cd samples/sample2-practical
pnpm run backup -- --label t577-pre
export MT_LLM_PROVIDER=ollama MT_LLM_BASE_URL=http://borispc3.ai:7869/v1 \
  MT_LLM_MODEL=igorls/gemma-4-12B-it-heretic-GGUF:latest MT_LLM_CACHE=false \
  MT_LLM_REASONING_EFFORT=none MT_TRANSLATE_BLOCK_LINES=4
pnpm run book -- --label t577a1   # attempt 1, rc 0, dirty (1 retry line) -> discarded
pnpm run book -- --label t577a2   # attempt 2, rc 0, clean
```

Both attempts exited rc 0. Total run wall: `t577a1` 1459.85 s, `t577a2` 1422.86 s.

Arm B (`--label t577b1`) was not started. Attempt 1 was dirty and needed its one rerun, and
attempt 2 closed at 09:19Z, 64 min after the task started. A full second arm (~24 min) would
have exceeded the 70 min cap and risked leaving the coder lane down.

## Lane

Before the arms: `ssh boris@borispc3.ai 'docker stop vllm-coder'` -> rc 0.
Warm probe with `reasoning_effort: "none"`, 4 xml lines: http 200, 2.79 s,
completion 89 tokens, all four `<translated>` blocks returned. `curl /api/ps` reported the gemma
tag with `size_vram == size` (8 056 293 293 bytes), so the model sat fully in VRAM.

After the arms: first `docker start vllm-coder` crashed with
`RuntimeError: Engine core initialization failed` because the gemma model still held card 1.
Fix: unload the model (`POST /api/generate` with `keep_alive: 0`), confirm the cards were free
(162 MiB / 19 MiB), then start again. Final state:

- `GET http://borispc3.ai:5013/v1/models` -> http 200, model `qwen3-coder-30b-a3b`.
- Real completion, `-H 'Content-Type: application/json'` -> http 200 in 0.21 s,
  `{"model":"qwen3-coder-30b-a3b","finish":"stop","content":"LANE OK"}`.
- `docker exec ollama nvidia-smi --query-gpu=index,memory.used --format=csv,noheader`:
  `0, 13750 MiB` and `1, 13718 MiB` (13.7 GiB per card).

## Config restore

Originals were copied to `/tmp` before the edit. Files were restored with `cp -a`.

| file | original sha256 | restored sha256 |
|---|---|---|
| `mt.json` | `3ffd86c2f86929022d36909f8f8547d08a168b7aa268ecb1969ac57ab2e5588f` | `3ffd86c2f86929022d36909f8f8547d08a168b7aa268ecb1969ac57ab2e5588f` |
| `mt.local.json` | `8f13ff4d72906e2085a858ad96f256206d31a49810920ebfc48c65e80e5a9fb2` | `8f13ff4d72906e2085a858ad96f256206d31a49810920ebfc48c65e80e5a9fb2` |

`diff -q` reports both pairs identical. Pre-run edited hashes (audit only):
`mt.json` `3e6c45704d2e804b7cd67940001bae00875b5f5c3f84ac41faa05cb2b867f488`,
`mt.local.json` `0cffa3b4fefae61d1999af69e539eb6d7a0b721bf349a2f46eb6d36eeb5ac278`.

## Stage walls

`jq '.stages.chapters.ms' runs/<label>/timings.json`:

| label | run id (chapters step) | chapters ms | rc | `grep -c 'retry='` | calls | fallbackLines |
|---|---|---|---|---|---|---|
| t577a1 (attempt 1, discarded) | `4d37e9a9-20261207-rose-zwod` | 1128155 | 0 | 1 | 89 | 5 |
| t577a2 (attempt 2, clean) | `4d37e9a9-20261207-blue-elhg` | 1103245 | 0 | 0 | 85 | 1 |

Attempt 1 was discarded under the pre-registered rule because
`.mt/runs/4d37e9a9-20261207-rose-zwod/logs/tool-chapter-body-translator-4.log` line 47 holds
`chapter=13 retry=skip:block-id-set`. That is a block-id-set retry, not the `retry:partial`
that T576 fixed. Attempt 2 has `retry_count=0` in
`.mt/runs/4d37e9a9-20261207-blue-elhg/logs/tool-chapter-body-translator-4.log`.

## Real calls, not cache replay

- `runs/t577a2/meta.json` records `knobs: {"MT_TRANSLATE_BLOCK_LINES":"4","MT_LLM_CACHE":"false",
  "MT_LLM_MODEL":"igorls/gemma-4-12B-it-heretic-GGUF:latest"}` and
  `resolved: {"tool":"ollama","model":"igorls/gemma-4-12B-it-heretic-GGUF:latest", ...}`.
- No `LLM response cache on` warning appears in either console log; that warning prints only when
  the cache is enabled.
- Per-chapter spans show model time. In `t577a2`, chapter 1 logs its slots at 09:00:13.082Z and
  its `calls=4` result at 09:03:16.561Z (183 s for four block calls, concurrency 3). The whole
  85-call stage took 1103 s. A cache replay finishes in seconds, not in this band.

## Per-chapter results

`t577a1` (attempt 1):

| ch | lines | calls | fallbackLines | retries |
|---|---|---|---|---|
| 1 | 16 | 4 | 0 | 0 |
| 2 | 15 | 4 | 0 | 0 |
| 3 | 16 | 4 | 0 | 0 |
| 4 | 13 | 4 | 0 | 0 |
| 5 | 14 | 4 | 0 | 0 |
| 6 | 14 | 4 | 0 | 0 |
| 7 | 16 | 4 | 0 | 0 |
| 8 | 16 | 4 | 0 | 0 |
| 9 | 13 | 4 | 0 | 0 |
| 10 | 14 | 4 | 0 | 0 |
| 11 | 15 | 4 | 0 | 0 |
| 12 | 15 | 5 | 1 | 0 |
| 13 | 16 | 8 | 4 | 0 (after `retry=skip:block-id-set`) |
| 14 | 15 | 4 | 0 | 0 |
| 15 | 13 | 4 | 0 | 0 |
| 16 | 16 | 4 | 0 | 0 |
| 17 | 14 | 4 | 0 | 0 |
| 18 | 15 | 4 | 0 | 0 |
| 19 | 16 | 4 | 0 | 0 |
| 20 | 15 | 4 | 0 | 0 |
| 21 | 13 | 4 | 0 | 0 |

`t577a2` (attempt 2):

| ch | lines | calls | fallbackLines | retries |
|---|---|---|---|---|
| 1 | 16 | 4 | 0 | 0 |
| 2 | 15 | 4 | 0 | 0 |
| 3 | 16 | 4 | 0 | 0 |
| 4 | 13 | 4 | 0 | 0 |
| 5 | 14 | 4 | 0 | 0 |
| 6 | 14 | 4 | 0 | 0 |
| 7 | 16 | 4 | 0 | 0 |
| 8 | 16 | 4 | 0 | 0 |
| 9 | 13 | 4 | 0 | 0 |
| 10 | 14 | 4 | 0 | 0 |
| 11 | 15 | 4 | 0 | 0 |
| 12 | 15 | 5 | 1 | 0 |
| 13 | 16 | 4 | 0 | 0 |
| 14 | 15 | 4 | 0 | 0 |
| 15 | 13 | 4 | 0 | 0 |
| 16 | 16 | 4 | 0 | 0 |
| 17 | 14 | 4 | 0 | 0 |
| 18 | 15 | 4 | 0 | 0 |
| 19 | 16 | 4 | 0 | 0 |
| 20 | 15 | 4 | 0 | 0 |
| 21 | 13 | 4 | 0 | 0 |

Chapters 4 and 6 ran `calls=4 fallbackLines=0 retries=0` in both attempts. The T576 parser fix
held on both chapters that produced the T569 `retry:partial` storms.

## Comparison with the T569 control arms

The clean T569 control arms are `t569d1` at 1173.38 s (97 calls, 11 fallbackLines) and `t569d3`
at 1153.68 s (90 calls, 3 fallbackLines); their spread is 1.71 %.

| pair | delta | percent |
|---|---|---|
| t577a2 1103.245 s vs t569d1 1173.38 s | -70.135 s | -5.98 % |
| t577a2 1103.245 s vs t569d3 1153.68 s | -50.435 s | -4.37 % |
| t577a2 1103.245 s vs control mean 1163.53 s | -60.285 s | -5.18 % |
| t577a1 1128.155 s vs t569d1 1173.38 s | -45.225 s | -3.85 % |
| t577a1 1128.155 s vs t569d3 1153.68 s | -25.525 s | -2.21 % |

One clean T577 arm against a control pair that spans 1.71 % cannot separate a 4-6 % shift from
lane noise. The 5 % gate is straddled: -4.37 % against the nearer control and -5.98 % against the
other. Under 5 % difference is written as noise, and no winner is picked.

The retry volume fell from 97 calls / 11 fallbackLines and 90 / 3 to 85 / 1. Chapters 4 and 6
were clean in 2 of 2 attempts. The wall did not collapse: it moved by 4-6 %, inside or at the
edge of the control spread. Verdict: the `retry:partial` volume was not the dominant term of the
chapters-stage wall. A residual exists on chapter 12 (5 calls, 1 fallback line, both attempts) and
chapter 13 hit one `skip:block-id-set` retry in attempt 1; both belong to a different retry class
than the mistyped `</related>` wrapper.

RESULT: failed: only one arm completed
