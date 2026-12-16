# Fixed attached-value bindings (candidate)

The independent JavaScript attached-struct emitter accepts val and val mut for its existing closed value domain. The existing explicit mut marker remains the only mutable-method permission. All locals still emit fixed JS const bindings; neither val nor legacy let may rebind in this slice. This does not claim general class ownership, loans, mutable class receivers, full four-mode binding semantics, GC-free execution or native AOT. Array syntax remains let-only. Existing planner is unchanged.

Executed the production parser/emitter and generated guest bodies in an isolated V8 context using the two unchanged helper sources at ce6134d2f641610f7eb49ba5deac79f76846d684, stripping only module import/export syntax and providing a UTF-8 byte-length implementation for TextEncoder. 8 positive and 7 rejection cases passed; Node ESM test wrapper and full regression suite remain CI gates.

**Historical receipt:** this fixed-only phase has been superseded by `docs/attached-four-binding-modes.md`. The current candidate admits checked ordinary `let` replacement; the counts and restrictions above describe the previous head only.
