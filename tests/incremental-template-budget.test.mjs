import test from 'node:test';
import assert from 'node:assert/strict';
import {compile,IncrementalSession} from '../src/compiler.mjs';
const source='fnc f():int{return 40;} pub fnc main():int{return f()+2;}';
const edited=source.replace('40','41');
const bad=source.replace('f()+2','missing()+2');
const execute=async code=>(await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))).main();
for(const relocatable of [false,true])test('retained UTF-8 budget with actual guests: '+relocatable,async()=>{
  const reference=new IncrementalSession();
  const clean=reference.build(source,{relocatable});
  const cost=reference.retainedBytes;
  assert.ok(cost>1 && cost<4*1024*1024);
  for(const budget of [0,cost-1,cost,4*1024*1024]){
    const cache=new IncrementalSession(budget);
    const first=cache.build(source,{relocatable});
    assert.equal(first.code,compile(source));
    assert.equal(first.code,clean.code);
    assert.equal(cache.retainedBytes,budget>=cost?cost:0);
    assert.equal(await execute(first.code),42n);
    const before=cache.retainedBytes;
    assert.throws(()=>cache.build(bad,{relocatable}));
    assert.equal(cache.retainedBytes,before);
    const warm=cache.build(source,{relocatable});
    assert.equal(warm.code,first.code);
    assert.equal(warm.reused,budget>=cost?2:0);
    const next=cache.build(edited,{relocatable});
    assert.equal(next.code,compile(edited));
    assert.equal(await execute(next.code),43n);
    assert.ok(cache.retainedBytes<=budget);
    const cold=cache.build(source,{cold:true,relocatable});
    assert.equal(cold.reused,0);
    assert.equal(cold.code,first.code);
    assert.equal(cache.retainedBytes,budget>=cost?cost:0);
  }
  for(const bad of [-1,4*1024*1024+1,1.5,NaN,'0',null])assert.throws(()=>new IncrementalSession(bad),/invalid incremental byte budget/);
  console.log('JS_TEMPLATE_BUDGET_PASS relocatable='+relocatable+' lanes=4');
});
