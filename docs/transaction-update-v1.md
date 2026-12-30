# Experimental single-key transaction entry

Compile [update.atto](../tests/fixtures/coordination/update.atto) with
`compileTransactionUpdateV1(source)` from `src/transaction-update-v1.mjs`.
The dedicated profile reserves the exact import and suspending apply signature
in the fixture. Its only operation is a single awaited transaction.update.
The binary main function uses the existing scalar-v1 integer compiler.

Write the returned entry and worker strings to separate trusted ESM files.
Spawn the worker in call mode with export main. The host calls
`await apply(coordinator, request, actor, delta, options)` on the entry.
Keep the matched artifacts together. The host selects the actor generation,
operation ID, key and provider. Only the two signed integers cross to the worker.
A successful update returns the positive committed revision. On
E_COORDINATION_OUTCOME_UNKNOWN reconcile the operation before attempting
another update. The provider must fence ownership and compare the snapshot
revision atomically with publication.

This compiler intrinsic is opt-in. General imports, arbitrary transaction
bodies, multi-key atomicity and direct lock handles are outside this profile.
The scalarSource output allows another backend to compile just the transition.
