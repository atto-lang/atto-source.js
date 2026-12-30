// Compile-time text only. Each emitted ESM instance owns its independent fuel.
// The host JS engine can allocate/collect; this does not claim engine-wide zero GC.
export const ENTRY_METERING_PRELUDE = Object.freeze([
  'let _cooperateTicks=0,_remainingPolls=32;',
  'const _budgetTrap=Object.freeze(Object.assign(new Error("untrusted execution budget exceeded"),{code:"ATTO_GUEST_FUEL_EXHAUSTED"}));',
  'function _exhausted(){throw _budgetTrap;}',
  'function _cooperate(){if(++_cooperateTicks!==128)return;_cooperateTicks=0;if(--_remainingPolls===0){_cooperate=_exhausted;throw _budgetTrap;}}'
]);
