// Build-time typed compiler records. Only a stable zero/nonzero test is
// admissible. Each arm is independently lowered, even for a known initial tag.
import {flattenLayout,expandSteps} from './rir2-layout.mjs';
import {lowerOwnedRegion} from './rir2-core.mjs';

export function lowerGuardedLayout(root,guardPath,whenZero,otherwise) {
  const {slots,paths}=flattenLayout(root);
  const guard=slots.find(s=>s.name===paths.get(guardPath));
  if (!guard || guard.mutable) throw new TypeError('immutable scalar guard required');
  const arms=[whenZero,otherwise].map(body=>
    lowerOwnedRegion(slots,expandSteps(paths,body)));
  // Only compiler-owned code templates and a validated integer index are
  // embedded. Never splice a user-provided field name or source expression.
  const bodies=arms.map(({module},i)=>module
    .replace('export function forward(', 'function forward'+i+'(')
    .replace('export function inverse(', 'function inverse'+i+'('));
  for(const fn of ['forward','inverse']) {
    bodies.push('export function '+fn+'(r){\nif(r['+guard.id+']===0n) '+
      fn+'0(r); else '+fn+'1(r);\n}\n');
  }
  return {guard:guard.id,paths,initial:arms[0].initial.slice(),arms,module:bodies.join('')};
}
