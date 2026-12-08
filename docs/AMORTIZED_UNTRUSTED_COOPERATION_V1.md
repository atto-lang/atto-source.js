# Amortized untrusted actor checkpoints — v1 (js)

## Contract

- Default slow-poll interval: **128 completed guest reductions**. The instrumented hot path uses a small integer countdown and a predictable branch; 64-bit aggregate accounting occurs only on the 128th reduction. A clock read, scheduler inspection, cancellation delivery, or runtime FFI is never performed on every iteration.
- A 512-backedge value is a *fairness handoff target*, not the hard tenant execution quota. After 512, slow polls remain at 128-edge boundaries; do not change to a slow poll on every overdue iteration. A separate safe critical-section exit may request one immediate poll.
- Replenishing a fairness slice must **never replenish hard tenant fuel**. Counter overflow saturates total accounting without disabling the independent window counter.
- Only committed backedges and compiler-verified call sites count. Untrusted source cannot mutate or bypass compiler-private counter state. Optimizer/codegen must retain checkpoint coverage; uninstrumented loop/cycle admission must fail closed.
- A slow poll may arrange resumable cooperation ONLY after the compiler proves a heap-resumable continuation, ownership-safe post-commit state, and absence of live critical/no-suspend loans. Otherwise use a defined trap/terminate path, never fake suspension of a native stack.
- Non-terminating imported/native/FFI work requires a separate isolate/process watchdog. A cooperative poll cannot make arbitrary native execution safe.

## Current backend status (2026-11-07)

Explicit `compileUntrusted`/`compileIRUntrusted` and CLI `--entry-metered-scalar` emit a 128-entry cold budget check and a nonrenewable 4096-entry trap. A branded hard-exhaustion error terminally retires the affected Node Worker; a generated 4096-entry DAG and sibling Worker are tested. There is still NO guest loop/actor lowering nor OS sandbox for hostile JS, and ordinary `compile` is intentionally unchanged.

## Missing compiler-backed gate

Instrument emitted program-v2 loops and actor callbacks, require a worker termination deadline and never claim synchronous JavaScript can suspend a native stack.

Acceptance: a pinned exact-head test run must execute real guest loops, recursion, cancellation, critical sections, 127/128/129/511/512/513 boundaries, overflow/saturation, tenant coexistence, and negative mutations where removing a checkpoint causes admission failure. Source-free or host-only tests are not guest execution evidence; steps=null/[] is runner admission failure, not a test pass or failure.


Current reconciliation: metering mode is separate from trusted incremental memo entries. The prelude does not allocate per entry; JS engine GC, native AOT, true continuation suspension and hard isolation are not established.
