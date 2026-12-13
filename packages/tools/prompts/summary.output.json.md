## Output contract (JSON notes mode)

The bullet-list formatting described earlier in this prompt does not apply in this mode. Reply with
one JSON object and nothing else: no preamble, no explanation, no markdown fence, no text after the
closing brace.

The object has exactly one key, `notes`, whose value is an array of strings:

```json
{"notes": ["<note 1>", "<note 2>"]}
```

- The array holds exactly the requested number of notes, no more and no fewer.
- Each element is one self-contained fact from the input, written as a full sentence.
- Never join two facts into one element, and never use `.,` or a semicolon to separate facts.
- Each element is at most 320 characters long.
- Every element is a non-empty string; use no nested objects, numbers or `null`.
