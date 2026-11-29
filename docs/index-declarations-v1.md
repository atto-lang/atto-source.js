# AttoIndex facts-v1 declaration pilot

Run `node bin/oreslang-jsc.mjs --index-facts-v1 SOURCE LOGICAL.atto`.
The logical path must be canonical workspace-relative UTF-8 with a maximum of 1024 bytes, without normalization, control characters, backslash, colon, empty or dot/traversal components. This branch uses the same validator as the sibling JS producer #372. Header line counts follow LF-delimited source bytes. The CLI admits
bounded regular UTF-8 files without a BOM and publishes JSONL only after
the compiler accepts the unit. No artifact is written by this command.
The existing static-facts-v0 and ordinary compile routes remain separate.

The opt-in projection uses the checked integer scalar IR from the normal
compiler pipeline. It rejects module identity erasure, RawPointer source
rewriting and nominal/synthesized method declarations. Function and ordered
parameter identities are actual compiler-resolved metadata; all functions
are explicitly partial and have unknown positions. Boolean parameters,
body facts, ownership, effects, source spans and other profiles are not
claimed. Source SHA-256 binds the admitted UTF-8 bytes, not compiler
attestation. This is a host-only pilot, not proof of native AOT or zero GC.

`node --test tests/index-declarations-v1.test.mjs` exercises the portable
integer scalar-chain corpus, ordered parameters, ESM byte stability,
invalid inputs and the real CLI. The scalar-chain fixture is independently
authored and shared with the Rust/Java/LLVM producer tests. Its expected
source digest is 0f1e58f6498709a43f27e086211ab9cf9290ea8b01ec2c7678326669c1472ea6.

Component evidence: 23 checks passed at source commit 7b5d218 using actual
compiler/exporter module bodies in a V8 isolate with a static import/export
adapter and independent UTF-8/SHA-256 implementations. The generated scalar
guest returned 22. This did not execute native Node module loading, filesystem
CLI or the full test suite. No release or cross-backend qualification claim.

## Experimental checked SSA sidecar
The separate host module `src/ssa-evidence-v1.node.mjs` exports
`ssaEvidenceV1(source, logicalUnit)`. It projects the compiler's checked
scalar-v1 IR into the AttoIndex experimental `atto-ssa-evidence-v1`
wire format. The pilot only admits closed integer functions, parameters,
constants, negation, addition/subtraction/multiplication and resolved
calls. Other operators and expressions reject rather than disappear.
Each function has one block, ordered definitions and an explicit return;
each call defines a unique occurrence ID in its owning function. It
preserves the source digest and normal compiler output. This is not a
native SSA backend, a source-to-artifact proof or a full coverage claim.
Run `node --test tests/ssa-evidence-v1.test.mjs`. No guest linkage is added.
