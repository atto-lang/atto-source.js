# Common advisory static facts v0 — JavaScript scalar compiler

`node bin/oreslang-jsc.mjs --static-facts input.ores` uses the same
`compileToIR` + `validateScalarIR` checked scalar source path as
JavaScript code generation. It emits v0 JSON, exact-byte SHA-256 identity,
canonical `__root__.name/arity` procedure IDs and direct-call edges
with `guard=unproved`, `fanout=1`.

The current scalar frontend cannot express loops, actors, `nb` Tasks,
callbacks, ownership or dynamic I/O. Do not interpret empty effect fields
as a whole-language security proof. Repeated caller/callee callsites fail
closed because v0 lacks callsite multiplicity. No execution-work,
zero-allocation, termination or static actor scheduling certification.
Program-v2 dialect is **not admitted** to this scalar fact command.

The CLI checks raw file bytes and rejects a leading UTF-8 BOM (the normal
`TextDecoder` would otherwise strip it before hashing). Malformed UTF-8,
unpaired surrogates, unknown calls and unverified scalar IR fail closed.
Run `node --test tests/static-facts-v0.test.mjs` and `npm test`.
Generated JSON is advisory, not authenticated compiler attestation.

## Experimental checked direct-call occurrence inventory

The separate compiler library API `staticCallSitesV1(source)` emits
`atto-static-call-sites/v1` from the same checked scalar IR. A site is keyed by
(the exact unit SHA-256, caller procedure identity, zero-based preorder
ordinal within that caller). Multiple sites may name the same callee; the
separate distinct-edge projection never represents dynamic call counts.
Ordinals are stable only within an identical source/IR profile; preorder is
not an evaluation-order guarantee or a source span. This is not DATA actor
communication: `communication_complete` is always false, even for empty
inventories. No compiler/artefact signature is claimed. The legacy v0 API and
its duplicate-callsite rejection remain unchanged.
