# Experimental canonical scalar CFG evidence

`oreslang-jsc --index-cfg-v1 SOURCE.atto LOGICAL.atto` projects the existing
validated Atto scalar/program-v2 IR after ordinary emission validation.
The legacy wrapping scalar-v1 backend is not used. The initial closed
straight-line integer profile admits literals, parameters, resolved
positional calls, checked add/subtract/multiply/divide and checked negation
(zero minus operand). Unsupported local/capture, named-call, remainder and
other expressions reject. It uses the existing canonical
`atto-index-scalar-cfg-v1` format; no guest instrumentation is added.
The restricted logical unit is at most 1024 UTF-8 bytes with .atto suffix;
source is at most 262144 bytes, output at most 1 MiB, functions <=65,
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
