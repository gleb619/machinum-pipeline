# Scored candidates: two-candidate experiment

`samples/sample2-practical/mt.scored-experiment.json` is the committed profile for the first real
two-candidate run: the free router id `particle-ai/particle-1:free` and the small model
`machinum:4b` on the remote ollama GPU box. The profile is a template. The endpoint is never
committed. Copy it over the gitignored `mt.local.json`, then export the endpoint:

```bash
cd samples/sample2-practical
cp mt.scored-experiment.json mt.local.json
export MT_OLLAMA_URL=http://<gpu-host>:<port>/v1   # include /v1
export MT_LLM_REASONING_EFFORT=none               # thinking-family model
export MT_SCORED=1 MT_SCORED_MAX_CANDIDATES=2 MT_LLM_CACHE=1
mt router -d                                      # the router candidate is keyless: keys live in the proxy
pnpm run check-llm
MT_ONLY_CHAPTERS=1,2 pnpm run book -- --label E-scored-2ch
```

The `router` candidate never carries a `use` vault ref. The proxy holds the OpenRouter keys. A
vault entry of provider `openrouter` next to the pinned provider `router` is a resolve-time error.
The `ollama` candidate reads `MT_OLLAMA_URL` and `MT_OLLAMA_MODEL`. Check `contentChars > 0` in the
`check-llm` row. A thinking model can spend the whole token budget on `reasoning` and return an
empty `content`.

## One GPU, two ollama candidates

Two ollama candidates on one GPU need VRAM for both models. When they do not fit, ollama reloads a
model on every call. The 120 s client timeout then fires on each block. Serialize the blocks and
raise the budget:

```bash
export MT_TRANSLATE_CONCURRENCY=1 MT_LLM_TIMEOUT_MS=300000
```

## Request budget

21 chapters × 3 blocks = 63 translate calls. Two candidates double that to 126 translate calls.
The analysis stages add about 66 more, so the whole run is about 192 requests.
`MT_QUOTA_EXPECTED_REQUESTS=192` covers the whole-run pre-flight for an `openrouter-free` or
`openrouter-pool` backend. The `router` backend is exempt from that check. Read
`curl $MT_ROUTER_URL/api/pool` instead. The free-tier guard (`:free` suffix, `MT_ALLOW_PAID`)
applies to every router candidate id.

## Other stages

The same profile shape works for `summary`, `proofread` and `titles`. Add
`llm.candidates.<stage>` with the same two entries. No code change is needed.
