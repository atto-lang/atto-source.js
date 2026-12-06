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
const initial=join(f,g,m);
const edited=join(f2,g,m);
const inserted=join(h,f2,g,m);
const reordered=join(m,g,h,f2);
const rewired=join(m,g2,h,f2);
const deleted=join(m,g2,h);
const cases=[
  [initial,42n], [edited,43n], [inserted,43n], [reordered,43n],
  [rewired,52n], [deleted,52n], [initial,42n]
];
async function run(code){
  return (await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))).main();
}
test('actual scalar compiler: warm and cold ESM agree across edits and rollback',async()=>{
  const session=new IncrementalSession();
  for(const [src,expected] of cases){
    const warm=session.build(src);
    const cold=new IncrementalSession().build(src,{cold:true});
    assert.equal(warm.code,cold.code);
    assert.equal(warm.code,compile(src));
    assert.equal(await run(warm.code),expected);
    assert.equal(await run(cold.code),expected);
    assert.equal(warm.emitted+warm.reused,describe(src,'workspace:parity','src/main.atto').declarations.length);
    const invalid=src.replace('return g()+1','return missing()+1');
    assert.throws(()=>session.build(invalid));
    const retry=session.build(src);
    assert.equal(retry.code,cold.code);
    assert.equal(retry.emitted,0);
    assert.equal(retry.reused,warm.emitted+warm.reused);
  }
});
test('checked dependency plan tracks semantic edits separately from relocations',()=>{
  const a=plan(initial,edited);
  assert.deepEqual(a.bodyChanged,['f']);
  assert.deepEqual(a.behaviorImpact,['f','g','main']);
  assert.deepEqual(a.interfaceImpact,[]);
  const b=plan(inserted,reordered);
  assert.deepEqual(b.bodyChanged,[]);
  assert.deepEqual(b.behaviorImpact,[]);
  assert.notDeepEqual(b.slotChanged,[]);
  assert.deepEqual(describe(inserted,'workspace:parity','src/main.atto'),describe(reordered,'workspace:parity','src/main.atto'));
  const c=plan(reordered,rewired);
  assert.deepEqual(c.bodyChanged,['g']);
  assert.deepEqual(c.behaviorImpact,['g','main']);
  assert.deepEqual(c.reverseDependencies.find(([n])=>n==='h'),['h',['g']]);
  assert.deepEqual(c.reverseDependencies.find(([n])=>n==='f'),['f',[]]);
  const d=plan(rewired,deleted);
  assert.deepEqual(d.removed,['f']);
  assert.deepEqual(d.behaviorImpact,['f']);
  assert.throws(()=>plan(initial,initial.replace(f,'')));
});
