# Bounded private record recovery

Run node --jitless --test tests/reversible-record.test.mjs in this checkout.
createRecord takes a trusted typed layout, steps, matching prevalidated
forward and inverse exports, and optional capacity and historyCapacity.
Use a top-level immutable zero mod64 mail field. The remaining slots hold
owned state. Signed i64 messages are projected to unsigned words during
a turn. The adapter discards the temporary mail word before publication.

Each accepted forward turn reserves room for its input. Each committed turn
retains one signed word in a private journal, bounded to 4096 entries.
A recovery fork copies the committed prefix and state. Each branch costs a
separate allocation and callers must bound the number of branches. Reordered
or substituted inputs are denied before admission. Every inverse must replay
to the prior state and the last inverse must restore the initial state.
rollback() returns an isolated historical snapshot and cannot modify the live
actor or undo external effects. This trusted host profile neither authenticates
module provenance nor implements distributed recovery or production guest syntax.
