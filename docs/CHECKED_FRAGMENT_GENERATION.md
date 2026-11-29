# Combined checked scalar IR and stable fragments

Opt-in fragments:true on the existing checked IR adapters retains one
authenticated generation containing the exact source digest, checked scalar
IR, and stable symbolic emission memo. The generation identity binds the
same compiler, target, ordered ABI and package plan as before, but survives
source edits. Exact source can skip the frontend; edited source always runs
the full frontend, then reuses matching symbolic fragments. No independent
two-slot publication; the current manifest is admitted before replacing
the combined generation. A valid but oversized generation is not retained.
The trusted signer remains responsible for compiler provenance. This is
not function-level checking on changed source, general HIR/MIR, or zero-GC.

Schema 2 additionally retains bounded parser-owned expression identities and the ordered declaration name/arity context. On a changed source the lexer, parser, preflight and effect checks still execute; an identical parsed function body and local parameters under an identical slot context can reuse its prior resolved numeric IR body. All bodies still undergo full structural/module validation and cycle checks; reused nodes count towards the global budget. A declaration reorder or signature arity change conservatively reruns resolution. This is selective scalar name/arity resolution, not skipped parsing, general type checking or ownership analysis. Specialized lowering without metadata uses normal compilation.

Expression identities are bounded prefix encodings with explicit node kinds, child arities and ordered payloads; oversized keys fall back to fresh resolution. A finite three-slot SMT model checks that identical ordered names and arities preserve numeric call resolution and arity admission, with witnesses showing why either fence cannot be dropped.

Resolution now maps prior functions by stable declaration name within the fenced unit. Unchanged parsed bodies relocate prior numeric call references through the current name table; missing or changed-arity callees trigger ordinary resolution. Reordering, adding or deleting unrelated declarations no longer forces unrelated functions to resolve. Full current module validation and cycle checks still run; relocation visits the reused body, so reuse counts are not a claim of zero traversal or measured speedup. The prior generation is authenticated, not a source provenance proof.
