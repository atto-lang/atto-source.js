# Scalar incremental dependency explanation

The closed scalar v1 profile has unique module-local names, no overloads and no
inlining. Both source revisions are fully checked before planning. Resolved
call targets are converted from numeric slots to declaration names for semantic
comparison, preserving evaluation order and argument structure. Reverse edges
from both versions capture removal and rebinding; body changes propagate
behavioral impact but not necessarily caller emission. Numeric slot movement
still requires current emitter relocation. This is a diagnostic plan, not a
trusted cache witness or incremental type checker. Parameter names/visibility
are conservatively treated as interface changes; rename tracking, package
qualification, effects, ownership and specialization remain future work.
