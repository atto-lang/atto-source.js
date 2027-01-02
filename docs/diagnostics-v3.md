# Compiler diagnostics v3

From the repository root with Node 22 or newer, run

```sh
node bin/diagnostics-v3.mjs src/main.atto "$(git rev-parse HEAD)" < src/main.atto
node --test tests/diagnostics-v3.test.mjs
```

The command checks one unit without running generated guest code or writing
artifacts. Use a relative ASCII .atto path, a nonzero lowercase 40-digit
revision and up to 64 KiB of UTF-8 source on stdin. The source hash covers
the original bytes. The compiler revision is declared by the caller.

Exit 0 emits an accepted v3 report. Exit 1 emits a rejected report with one
structured E_ diagnostic from the compiler. Exit 2 means no report is
available. This includes legacy failures without a structured E_ code,
invalid requests, invalid UTF-8 and unsupported compiler failures. Discard
any output on transport failure. The command does not infer codes from prose.

Positions are one-based Unicode scalar columns and LF lines. If the source
mapping is uncertain, the position is unknown. AttoIndex expects a JSONL
request with source, independently established expected identity and this
report. See atto-common-source diagnostics/native-parity.mjs.
