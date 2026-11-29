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
