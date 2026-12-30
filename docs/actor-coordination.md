# Actor coordination host adapter

Use a single ActorCoordination instance per trusted authority namespace.
The scheduler authenticates requests, assigns unique operation IDs, charges
bytes, serializes serial actors, and closes admission before retiring an
incarnation. Concurrent actors may run independent operations on distinct
keys. Existing DurableLockQueues callers keep per-actor exclusion by default.

The injected asynchronous provider must acquire an expiring grant for the
ticket, conditionally release exactly that grant and atomically verify both
the grant and expected revision when publishing. Handle abort signals and
impose I/O deadlines in the provider. A grant arriving after cancellation is
released without entering the body. The body must cooperate with the signal,
avoid nested lock acquisition and await its single write. Holding a grant
does not authorize external unguarded effects. Do not retry an ambiguous
outcome without resolving it via a provider-specific durable operation ID.
Quiescence depends on provider and body settlement. This adapter has no
network transport, guest ABI or durable journal of its own.

runTransition accepts a precompiled or Worker-dispatched (i64, i64) -> i64 export.
The trusted provider supplies a snapshot with bigint revision and value.
It must publish against exactly the snapshot revision and live grant in one
storage operation. The provider defines the initial value for absent data.
An arithmetic trap exits before publication. This path compiles the pure
state change only. Admission, suspension and release remain host operations.
