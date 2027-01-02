import assert from 'node:assert/strict';
import {compileVerifiedStrict} from '../src/program-v2.mjs';

const source = (body, clause='', arg=6) => `type Small = int where self >= 1 and self <= 8;
fnc guarded(int x, Small limit) -> int ${clause} { ${body} }
pub fnc main() -> int { return guarded(${arg}, 3); }`;
for (const guard of ['0 < x', 'limit < x', 'x >= limit', 'limit == x']) {
  const bytes = compileVerifiedStrict(source('if '+guard+' { return Integer.div_trunc(42,x); } return 0;'));
  const guest = await import('data:text/javascript;base64,'+Buffer.from(bytes).toString('base64'));
  assert.equal(guest.main(), guard==='limit == x' ? 0n : 7n);
}
for (const guard of ['x < limit','limit != x','x >= 0','0 <= x','x == x']) {
  assert.throws(()=>compileVerifiedStrict(source('if '+guard+' { return Integer.div_trunc(42,x); } return 0;')), /E_VERIFY_UNPROVEN:/);
}
const cap='ensures result <= x';
assert.throws(()=>compileVerifiedStrict(source('if x >= 0 { return 0; } return 0;',cap)), /E_REFINEMENT_POSTCONDITION:/);
assert.throws(()=>compileVerifiedStrict(source('let int d = x; if x > 0 { d = 42; } return d;',cap)), /E_REFINEMENT_POSTCONDITION:/);
for(const arg of [-5,0,7]){
  const code=compileVerifiedStrict(source('if x >= 0 { return 0; } return x;',cap,arg));
  const guest=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
  assert.equal(guest.main(), BigInt(Math.min(arg,0)));
}
