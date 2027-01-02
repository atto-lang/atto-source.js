import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2} from '../src/program-v2.mjs';
const pre='fnc combine(int a,int b):int{return a*10+b;} ';
const source=expr=>pre+'pub fnc main():int{return '+expr+';}';
async function execute(src){return (await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(compileProgramV2(src)))).main();}
test('static bare call is ordinary checked invocation independent of sign trivia',async()=>{
  for(const [direct,bare,want] of [
    ['combine(4,2)','combine.call 4,2',42n],
    ['combine(-5,4)','combine.call -5,4',-46n],
    ['combine(-5,4)','combine.call - 5,4',-46n],
    ['combine(-5,4)','combine.call -/*gap*/5,4',-46n],
    ['combine(+4,2)','combine.call + /*gap*/ 4,2',42n],
    ['combine(-(3+2),4)','combine.call - (3+2),4',-46n],
    ['combine(b:2,a=4)','combine.call b:2,a=4',42n],
    ['combine(4,2)','(combine.call 4,2)',42n],
  ]){
    assert.deepEqual(compileToProgramIRV2(source(bare)),compileToProgramIRV2(source(direct)),bare);
    assert.equal(compileProgramV2(source(bare)),compileProgramV2(source(direct)),bare);
    assert.equal(await execute(source(bare)),want,bare);
  }
  const single='fnc negate(int x):int{return -x;} pub fnc main():int{return ';
  assert.equal(await execute(single+'negate.call - 42;}'),42n);
});
test('initializer, stored product and grouped-result preserve the direct plan',async()=>{
  const init=pre+'pub fnc main():int{val n=combine.call 4,2;return n;}';
  const direct=init.replace('combine.call 4,2','combine(4,2)');
  assert.deepEqual(compileToProgramIRV2(init),compileToProgramIRV2(direct));
  assert.equal(await execute(init),42n);
  const product=pre+'pub fnc main():int{val args=Tuple.of(4,2);return combine.apply args;}';
  const delimited=product.replace('combine.apply args','combine.apply(args)');
  assert.deepEqual(compileToProgramIRV2(product),compileToProgramIRV2(delimited));
  assert.equal(await execute(product),42n);
  assert.equal(await execute(source('(combine.call 4,1)+1')),42n);
});
test('no arity fallback, lexical shadowing, multiline or implicit grouping',()=>{
  for(const expr of ['combine.call - 4','combine.call 4,2,1','combine::call 4,\n2',
    'combine.call -\n4,2','combine.call 4,2 |> combine','combine(combine.call 4,2,0)',
    'combine.call a:4,a=2','combine.call a=4,2','combine.call 4,','combine.apply 4,2'])
    assert.throws(()=>compileProgramV2(source(expr)),undefined,expr);
  assert.throws(()=>compileProgramV2(pre+'pub fnc main():int{val combine=1;return combine.call - 5,4;}'),/E_BARE_INTRINSIC/);
});
