import test from 'node:test';
import assert from 'node:assert/strict';
import {compileAttoScalarV1,compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
import {cases,points,errorOrder} from './checked-add-order-oracle.mjs';
const source=`pub fnc sum_left(int a,int b,int c): int { return (a+b)+c; }
pub fnc sum_right(int a,int b,int c): int { return a+(b+c); }
pub fnc error_left(int a,int b,int c): int { return (a+b)+Integer.div_trunc(1, c); }
pub fnc error_right(int a,int b,int c): int { return Integer.div_trunc(1, c)+(a+b); }
`;
function assertOutcome(fn,args,expected,label){
  if(expected[0]==='value')assert.equal(fn(...args),expected[1],label);
  else {
    const code=expected[0]==='division_by_zero'?'division_by_zero':'integer_overflow';
    const prefix=code==='division_by_zero'?'ORES_I64_DIVISION_BY_ZERO:':'ORES_I64_OVERFLOW:';
    assert.throws(()=>fn(...args),e=>e instanceof RangeError&&e.code===code&&e.message.startsWith(prefix),label);
  }
}
test('real emitted ESM preserves checked addition grouping and first-error category',async()=>{
  const esm=compileAttoScalarV1(source);
  assert.equal(compileProgramV2(source),esm);
  assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(source)))),esm);
  const guest=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
  let grouping=0,errorPrecedence=0;
  for(const {a,b,c,right,expected} of cases()){
    assertOutcome(right?guest.sum_right:guest.sum_left,[a,b,c],expected,`sum ${a},${b},${c},${right}`);grouping++;
  }
  for(const a of points)for(const b of points)for(const c of points)for(const right of [false,true]){
    assertOutcome(right?guest.error_right:guest.error_left,[a,b,c],errorOrder(a,b,c,right),`error ${a},${b},${c},${right}`);errorPrecedence++;
  }
  assert.equal(grouping,1458);assert.equal(errorPrecedence,1458);
  console.log(`JS_CHECKED_ADD_ORDER_GUEST_PASS grouping=${grouping} error_precedence=${errorPrecedence}`);
});
