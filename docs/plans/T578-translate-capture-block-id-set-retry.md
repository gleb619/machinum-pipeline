# T578 — translate: capture the `retry=skip:block-id-set` reply that rejects a whole block

## Keywords

blockCandidates, extractXmlResultEntries, retry:skip:block-id-set, fallbackLines,
MT_TRANSLATE_PROMPT_LOG, MT_TRANSLATE_BLOCK_LINES, samples/sample2-practical, chapter13

## Goal

T577 ran the 21-chapter book twice on the same tree (`0ec144a0`, block 4, cache off,
`igorls/gemma-4-12B-it-heretic-GGUF:latest`). Attempt 1 logged one
`chapter=13 retry=skip:block-id-set` and spent `calls=8 fallbackLines=4` on that chapter; attempt 2
logged none. The whole-block rejection costs four per-line fallback requests, so the chapter's cost
doubles whenever it fires. Nobody has seen the reply that triggers it.

Question: what does the model emit for ch13's block that makes the id-set check reject the block?

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 25m

## Steps

- [x] Take the cards: `ssh boris@borispc3.ai 'docker stop vllm-coder'`, then confirm the ollama lane
  answers (`curl -s http://borispc3.ai:7869/v1/models`) and `docker exec ollama ollama ps` shows the
  gemma tag at ~100 % GPU after one warm request. Check `pgrep -fa 'pipelines/(chapters|translate-chapters)'`
  is empty first.
- [x] Replay chapter 13 alone, block 4, cache off, debug dump on:
  `MT_TRANSLATE_DEBUG=1 MT_LLM_CACHE=false MT_TRANSLATE_BLOCK_LINES=4
  MT_LLM_MODEL=igorls/gemma-4-12B-it-heretic-GGUF:latest MT_LLM_REASONING_EFFORT=none
  pnpm run book -- --label t578c13 --stages chapters --only 13` in `samples/sample2-practical`.
  `run-book` canonicalizes `--only 13` into `MT_ONLY_CHAPTERS=13`; the debug dump lands in
  `/tmp/mt-translate-debug/13/` as the block prompt, the raw reply and the parsed candidates.
  There is no `MT_TRANSLATE_PROMPT_LOG` knob in the translate stage.
  Repeat up to 4 times; the retry fired on 1 of 2 full-book attempts, so one replay proves nothing.
- [x] For every replay that logs `retry=skip:block-id-set`, save the offending reply verbatim from
  the debug dump under `/tmp/mt-translate-debug/13/` and print the `<id>` sequence the model
  emitted beside the ids the block requested.
- [x] Classify the failure from that reply: repeated id, omitted id, merged entry, or an entry that
  carries a newline. Name which.
- [x] `ssh boris@borispc3.ai 'docker start vllm-coder'`; then `/v1/models` 200, one real completion
  with `-H 'Content-Type: application/json'`, `nvidia-smi` at 13.7 GiB per card, and the sample's
  `mt.json` / `mt.local.json` byte-identical to their pre-run `sha256sum`.

## Stopping number

At least one captured reply that reproduces `retry=skip:block-id-set`, with the emitted id sequence
printed beside the requested one, and the failure class named (repeat / omission / merge / embedded
newline).

## Done when

- The captured reply and both id sequences are in the result file, not paraphrased.
- The failure class is named, and the fix it implies is either a one-line parser change with a
  regression test named, or an explicit "not fixable in the parser" with the reason.
- The lane is restored and the sample configs are byte-identical (`sha256sum` before and after).
- No commit from the experiment run; the controller gates and commits.

## Result

The rejection fired on the first replay. The captured reply is a phantom id: the model returned a
fifth entry for a four-line block. The failure class is **an id outside `1..count`** (not a
repeated id, not an omitted id, not a merged entry, not an embedded newline).

### Run

| item | value |
|---|---|
| command | `pnpm run book -- --label t578c13a1 --stages chapters --only 13` |
| sample | `samples/sample2-practical` |
| lane | box ollama `http://borispc3.ai:7869/v1`, `igorls/gemma-4-12B-it-heretic-GGUF:latest` |
| run id | `4d37e9a9-20261207-rose-hdxe` |
| stage | `chapters` ok, 77.505 s |
| chapter 13 | `lines=16 calls=8 fallbackLines=4 retries=0` |
| debug dump | `/tmp/mt-translate-debug/13/`, copy in `/tmp/t578-capture/attempt1/` |

The block had four lines, so the prompt asked for the ids `1,2,3,4`. The model emitted the ids
`1,2,3,4,5,5` across six `<result>` openers. The parser kept five entries, because the first id-5
entry carries an `<origin>` and no `<translated>`, and `blockReplyEntries` drops an entry without a
`<translated>` child.

| ids | values |
|---|---|
| requested | `1,2,3,4` |
| emitted (parsed) | `1,2,3,4,5` |
| emitted (raw openers) | `1,2,3,4,5,5` |

The check therefore threw first on the out-of-range id, before it could see the repeated id 5:

```text
block reply id set error: id 5 outside 1..4 (5 entries for 4 lines)
```

### The reply, verbatim

`011-block-reply.txt` from the debug dump:

```xml
<result><id>1</id><translated>— Вы угрожаете мне? — спросила Надя. — Я говорю тебе то, что и так является правдой, — ответил он. — Это не одно и то же. You're архивист. Ты должна понимать разницу.</translated></result>
<result><id>2</id><translated>Позади них, из комнаты, раздался голос Артура. «Eleven forty! Somebody запишите это. Somebody запишите это в книгу». Лицо Десмонда не изменилось, но он крепче сжал рукоять зонта, и Надя заметила это, и он знал, что она заметила.</translated></result>
<result><id>3</id><translated>Она вышла через вестибюль, отметилась и вышла на парковку, где в воротнике скапливались капли дождя. Ее руки дрожали на руле зеленой Volvo на всем пути вниз по Беллвезер-Хилл. Она по привычке включила радио. Кассетный магнитофон был сломан. Обогреватель щелкнул и взревел.</related>
<result><id>4</id><translated>Она была напугана и ехала медленно, думая: он пришел, потому что она была там, и он знал, что сказал его отец, и он боялся старика в кресле. Вот за что стоило держаться. Он боялся старика в кресле, а это значило, что старик все еще знал что-то такое, чего стоило бояться.</related>
<result><id>5</id><origin>The truth was, he was afraid of the truth.</origin></result>
<result><id>5</id><translated>Правда заключалась в том, что он боялся истины.</translated></result>
```

### Class

The model invented a fifth source line and labelled it id 5. Two properties of the reply matter.

1. The invented origin is not a source line of the block. It is not a source line of the chapter
   either: `grep "The truth was" chapters/prepared/chapter13.md` finds nothing.
2. The four in-range entries carry the right lines. Entry 1 answers origin 1 ("Are you threatening
   me?"), entry 2 answers origin 2 ("Behind them, from the room, Arthur's voice rose"), entry 3
   answers origin 3 ("She walked out through the lobby"), entry 4 answers origin 4 ("She was
   frightened, and she drove slowly"). The block was not shifted.

Two defects of the same reply appear beside the phantom id. Entries 3 and 4 close with `</related>`
instead of `</translated>` and never close their `<result>`. The T576 fix kept them readable: the
value ends at the mistyped tag. The id-set check still rejected the whole block.

### Not fixable in the parser

The parser cannot relax this check safely. The reply carries no origin echo for entries 1 to 4, so
the parser cannot prove that entry k holds source line k. Dropping the out-of-range entry and
keeping ids 1 to 4 would accept the reply, and it would also accept a renumbered reply, the case
`assertCompleteBlockIdSet` exists to catch. The whole-reply rejection is what routes such a reply
to the per-line fallback, and the per-line path is alignment-safe because each request carries one
source line.

The sound fix needs the model to echo the origin, so the parser can align by origin instead of by
id. That is a prompt change plus a parser change, not a one-line parser change.

### Cost

The rejection cost four extra per-line requests. The chapter log shows the fallback phase from
`10:05:29.211` to `10:05:40.435`, so 11.2 s of wall time at concurrency 3. The 21-chapter stage
measured +24.9 s for the arm with the rejection against the clean arm (T577: 1128.155 s against
1103.245 s), which is 2.3 %. T577 already showed that the retry volume is not the dominant term of
the stage.

### Lane and config restore

| item | before | after |
|---|---|---|
| `mt.json` sha256 | `3ffd86c2f86929022d36909f8f8547d08a168b7aa268ecb1969ac57ab2e5588f` | same |
| `mt.local.json` sha256 | `8f13ff4d72906e2085a858ad96f256206d31a49810920ebfc48c65e80e5a9fb2` | same |

`docker start vllm-coder` reports `vllm-coder`. `GET http://borispc3.ai:5013/v1/models` returns
200, a real completion returns `LANE OK`, and `nvidia-smi` reports 13772 MiB and 13740 MiB per card.

<!-- provenance: row=e98978ffde93 -->