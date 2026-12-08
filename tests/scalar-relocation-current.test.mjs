import test from 'node:test';
import assert from 'node:assert/strict';
import {compile,IncrementalSession} from '../src/compiler.mjs';

const run=async code=>(await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))).main();
const units=[
 'fnc a():int{return 10;}',
 'fnc b():int{return 20;}',
 'fnc add(int x,int y):int{return x+y;}',
 'pub fnc main():int{return add(a(),add(b(),a()));}'
];
function* perms(a){if(a.length===0){yield [];return;}for(let i=0;i<a.length;i++)for(const tail of perms(a.filter((_,j)=>i!==j)))yield [a[i],...tail];}
test('current call occurrences relocate through every declaration permutation',async()=>{
 const s=new IncrementalSession();
 const initial=s.build(units.join(' '),{cold:true,relocatable:true});
 assert.deepEqual([initial.emitted,initial.reused],[4,0]);
 for(const order of perms(units)){
  const source=order.join(' '), next=s.build(source,{relocatable:true});
  assert.deepEqual([next.emitted,next.reused],[0,4]);
  assert.equal(next.code,compile(source));
  assert.equal(await run(next.code),40n);
 }
 const source=units.join(' ').replace('add(b(),a())','add(b(),b())');
 const changed=s.build(source,{relocatable:true});
 assert.deepEqual([changed.emitted,changed.reused],[0,4]);
 assert.equal(changed.code,compile(source));assert.equal(await run(changed.code),50n);
 const bad=source.replace('add(b(),b())','missing(b(),b())');
 assert.throws(()=>s.build(bad,{relocatable:true}));
 const recovered=s.build(source,{relocatable:true});
 assert.deepEqual([recovered.emitted,recovered.reused],[0,4]);
 assert.equal(recovered.code,changed.code);
 const legacy=s.build(source);
 assert.deepEqual([legacy.emitted,legacy.reused],[4,0]);assert.equal(legacy.code,changed.code);
 assert.throws(()=>s.build(source,{relocatable:'yes'}));
});
test('inserted declarations relocate definitions and repeated nested calls',async()=>{
 const s=new IncrementalSession();s.build(units.join(' '),{relocatable:true});
 const source='fnc unused():int{return 7;} '+units.join(' ');
 const added=s.build(source,{relocatable:true});
 assert.deepEqual([added.emitted,added.reused],[1,4]);
 assert.equal(added.code,compile(source));assert.equal(await run(added.code),40n);
 const removed=s.build(units.join(' '),{relocatable:true});
 assert.deepEqual([removed.emitted,removed.reused],[0,4]);assert.equal(removed.code,compile(units.join(' ')));
});
