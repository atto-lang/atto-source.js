# Scalar entry-count instrumentation v1

Explicit JS compiler API: compileScalarEntryCountsV1(source). The ordinary compileAttoScalarV1 path is unchanged. This pilot accepts only the existing root signed-integer scalar IR subset. It emits one direct entry increment per typed function, after argument checks, before evaluation. Internal calls count too; a function that subsequently traps still counts as entered. Failed argument checks and rejected overload dispatch do not count.

The emitted ESM has no profiling import, clock, callback, dynamic compiler or reset. Counts use exact JS Number integers through 2^32-1, then remain saturated with a sticky loss indication on further entries. Snapshot allocates immutable host-visible copies outside the increment path. This is not a JS heap/GC guarantee. A module instance owns its counts; the host must serialize observations and bind them to the actual source/artifact and instance identity.

Site IDs are build-local ordinals, never shared registry probe IDs or source-stable semantic identities. This is entry-only, not wall spans or retained edge census; it cannot be admitted as the profiler's full span-plan ABI. No native AOT, JIT, time, actor, scheduler, alloc or race claim. Existing scalar compiler restrictions remain. Actual compiled guest execution is required before qualification.

Test: node --test tests/scalar-entry-counts.test.mjs.

## Separate call-count contract

compileScalarCallCountsV1 adds normal and exceptional termination counts for the same narrow checked scalar subset. Entry increments after parameter validation; the validated return expression is evaluated exactly once; an exception escaping that function is counted and rethrown unchanged. No classification as language throw, panic, raise, cancellation, or scheduler events. Quiescent unsaturated rows must satisfy entered = normal + exceptional. A saturated row is a lower bound, not exact accounting. No live/in-flight snapshot or cross-thread guarantees. The entry-only and ordinary APIs retain their prior shape; the call-count snapshot uses a distinct export. Actual guest CI remains required. No claim of a full semantic site map or zero allocation on JS.

## Saturation boundary regression

The dedicated guest test compiles a single scalar division function, then modifies only the exact emitted counter initializer literals in a test copy to start from valid, quiescent near-cap states. Actual compiler-emitted normal/exceptional increment paths execute at the u32 boundary, checking that reaching MAX is still exact, the next entry makes saturation sticky, either exit counter clamps, split exit sums above MAX remain observable, and rejected parameters do not increment. The ordinary artifact is compared for return and exception behavior. This is test-seeded emitted-code execution, not billions of naturally accumulated calls, a production seed API, a native AOT guarantee, or a proof of zero allocation. Matches the typed consumer in atto-profiler.rs#8. Exact-head CI required.

## Host interchange pilot

The six-call compiled fixture now passes its actual immutable call-count snapshot through a test-only host frame encoder. The 24-byte header is ATTOCC01, u32 LE count, zero reserved u32, u64 LE ordinal; each 20-byte row has site/entered/normal/exceptional u32 LE, saturation byte and three reserved zeros. It logs exact frame hex and source/artifact/frame SHA256, checking a golden consumed by atto-profiler.rs#8. Serialization is outside the guest and does not alter the ordinary compiler or profiling API. A matching golden is not independently authenticated transfer; CI must execute the emitted guest. No source export or new runtime protocol adoption.
