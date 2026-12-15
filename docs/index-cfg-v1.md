# Experimental canonical scalar CFG evidence

`oreslang-jsc --index-cfg-v1 SOURCE.atto LOGICAL.atto` projects the existing
validated Atto scalar/program-v2 IR after ordinary emission validation.
The legacy wrapping scalar-v1 backend is not used. The initial closed
straight-line integer profile admits literals, parameters, resolved
positional calls, checked add/subtract/multiply/divide and checked negation
(zero minus operand). Unsupported local/capture, named-call, remainder and
other expressions reject. It uses the existing canonical
`atto-index-scalar-cfg-v1` format; no guest instrumentation is added.
Logical unit identities use the same lossless UTF-8 path contract as declaration facts (no suffix or separate length restriction); the receipt budget remains enforced.
Source is at most 262144 bytes, output at most 1 MiB, functions <=65,
parameters <=16 per function, definitions <=4096, uses <=16384.

Executed exact fetched compiler/projection module bodies with a static
ESM adapter and independent UTF-8/SHA-256 shims. 325 admitted source
programs (324 arithmetic and the shared nested-call chain) passed the
actual independent AttoIndex checker. Seven negative source/unit cases
rejected. Separate synthetic IR projection corpus: 485 accepted, five
rejected (before the explicit unit-profile correction). The actual Node
CLI test is authored, not executed. The committed signed-i64 SMT model
was checked locally with libz3: four UNSAT invariants and two SAT mutation
controls. It is a bitvector arithmetic model, not compiler refinement or
runtime trap-equivalence certification.

## Public entrypoint parity

The CFG-only projection now admits public root integer callables. The declaration and direct-call inventory profiles retain their existing non-public restriction; no module/export/namespace or broader expression admission changes. This makes the same `pub fnc main()` source usable for both real ESM guest execution and the canonical CFG report. Added four positive guest operations with exact source digest and operand IDs, and negative guest controls for intermediate overflow and division by zero. The ordinary emitter is unchanged; no check elision or proof admission. Actual source-owned Node execution is required.
