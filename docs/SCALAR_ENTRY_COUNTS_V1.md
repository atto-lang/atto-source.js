# Scalar entry-count instrumentation v1

Explicit JS compiler API: compileScalarEntryCountsV1(source). The ordinary compileAttoScalarV1 path is unchanged. This pilot accepts only the existing root signed-integer scalar IR subset. It emits one direct entry increment per typed function, after argument checks, before evaluation. Internal calls count too; a function that subsequently traps still counts as entered. Failed argument checks and rejected overload dispatch do not count.

The emitted ESM has no profiling import, clock, callback, dynamic compiler or reset. Counts use exact JS Number integers through 2^32-1, then remain saturated with a sticky loss indication on further entries. Snapshot allocates immutable host-visible copies outside the increment path. This is not a JS heap/GC guarantee. A module instance owns its counts; the host must serialize observations and bind them to the actual source/artifact and instance identity.

Site IDs are build-local ordinals, never shared registry probe IDs or source-stable semantic identities. This is entry-only, not wall spans or retained edge census; it cannot be admitted as the profiler's full span-plan ABI. No native AOT, JIT, time, actor, scheduler, alloc or race claim. Existing scalar compiler restrictions remain. Actual compiled guest execution is required before qualification.

Test: node --test tests/scalar-entry-counts.test.mjs.
