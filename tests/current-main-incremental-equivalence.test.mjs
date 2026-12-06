import test from 'node:test';
import assert from 'node:assert/strict';
import {compile, IncrementalSession} from '../src/compiler.mjs';
import {planScalarSourceChanges as plan, describeQualifiedScalarSource as describe} from '../src/scalar-incremental-plan.mjs';

const f='fnc f():int{return 40;}';
const f2='fnc f():int{return 41;}';
const h='fnc h():int{return 50;}';
const g='fnc g():int{return f()+1;}';
const g2='fnc g():int{return h()+1;}';
const m='pub fnc main():int{return g()+1;}';
const join=(...x)=>x.join(' ');
const initial=join(f,g,m), edited=join(f2,g,m), inserted=join(h,f2,g,m);
const reordered=join(m,g,h,f2), rewired=join(m,g2,h,f2), deleted=join(m,g2,h);
const cases=[[initial,42n],[edited,43n],[inserted,43n],[reordered,43n],
  [rewired,52n],[deleted,52n],[initial,42n]];
async function run(code){
  return (await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))).main();
}
for(const relocatable of [false,true]){
  test('warm/cold ESM and rollback: relocatable='+relocatable,async()=>{
    const session=new IncrementalSession();
    for(const [src,expected] of cases){
      const warm=session.build(src,{relocatable});
      const cold=new IncrementalSession().build(src,{cold:true,relocatable});
      assert.equal(warm.code,cold.code);
      assert.equal(warm.code,compile(src));
      assert.equal(await run(warm.code),expected);
      assert.equal(await run(cold.code),expected);
      const count=describe(src,'workspace:parity','src/main.atto').declarations.length;
      assert.equal(warm.emitted+warm.reused,count);
      assert.throws(()=>session.build(src.replace('return g()+1','return missing()+1'),{relocatable}));
      for(const cold of ['false',0,null,{}])
        assert.throws(()=>session.build(src,{cold,relocatable}),/invalid cold build mode/);
      assert.throws(()=>session.build(src,{relocatable:'true'}),/invalid relocation mode/);
      const retry=session.build(src,{relocatable});
      assert.equal(retry.code,cold.code);
      assert.equal(retry.emitted,0);
      assert.equal(retry.reused,count);
    }
  });
}
test('validated dependency plan distinguishes semantic changes from reorder',()=>{
  assert.deepEqual(plan(initial,edited).behaviorImpact,['f','g','main']);
  assert.deepEqual(plan(inserted,reordered).behaviorImpact,[]);
  assert.deepEqual(describe(inserted,'workspace:parity','src/main.atto'),
    describe(reordered,'workspace:parity','src/main.atto'));
  assert.deepEqual(plan(reordered,rewired).behaviorImpact,['g','main']);
  assert.deepEqual(plan(rewired,deleted).removed,['f']);
});
function permutations(a){
  return a.length===0?[[]]:a.flatMap((v,i)=>
    permutations(a.filter((_,k)=>k!==i)).map(p=>[v,...p]));
}
test('relocation preserves nested call argument order across all 24 declaration permutations',async()=>{
  const ds=['fnc a():int{return 10;}','fnc b():int{return 20;}',
    'fnc pair(int x,int y):int{return x*10+y;}',
    'pub fnc main():int{return pair(a(),b());}'];
  const session=new IncrementalSession();
  const orders=permutations(ds);
  assert.equal(orders.length,24);
  for(const order of orders){
    const src=join(...order);
    const w=session.build(src,{relocatable:true});
    assert.equal(w.code,compile(src));
    assert.equal(await run(w.code),120n);
    const swapped=src.replace('pair(a(),b())','pair(b(),a())');
    const x=session.build(swapped,{relocatable:true});
    assert.equal(x.code,compile(swapped));
    assert.equal(await run(x.code),210n);
    assert.equal(x.emitted,0);
  }
});
