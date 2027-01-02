import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,ProgramCompileError} from '../src/program-v2.mjs';

function compile(outer,inner){
  return compileProgramV2(`
    fnc relay(@${outer} Fnc<int,int> op, int v): int { return apply(op,v); }
    fnc apply(@${inner} Fnc<int,int> f, int x): int { return f(f(x)); }
    fnc inc(int n): int { return n+1; }
    pub fnc main(): int { return relay(inc,40); }
  `);
}
test('forwarding uses inclusive numeric endpoints',async()=>{
  const code=compile('between(2,4294967295)','exactly(2)');
  const guest=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
  assert.equal(guest.main(),42n);
});
test('finite bounds differ from infinity, reject malformed and unmet counts',()=>{
  for(const [outer,inner,reason] of [
    ['at_most(4294967295)','at_least(2)','ANNOTATION'],
    ['many','exactly(0)','ANNOTATION'],['many','at_most(4294967296)','ANNOTATION'],
    ['many','between(3,1)','ANNOTATION'],['many','exactly(3)','MIN'],
    ['many','at_most(1)','MAX']
  ]) assert.throws(()=>compile(outer,inner),e=>e instanceof ProgramCompileError&&e.code==='E_CALLBACK_'+reason);
});
