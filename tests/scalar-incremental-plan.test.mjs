import test from 'node:test';
import assert from 'node:assert/strict';
import {compile,IncrementalSession} from '../src/compiler.mjs';
import {planScalarSourceChanges as plan} from '../src/scalar-incremental-plan.mjs';
const decls=['fnc f():int{return 40;}','fnc g():int{return f()+1;}','pub fnc main():int{return g()+1;}','fnc unused():int{return 0;}'];
const source=decls.join(' ');
const load=code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
test('body edits propagate behavioral impact but not fragment emission',async()=>{
 const edited=source.replace('return 40','return 41'),r=plan(source,edited);
 assert.deepEqual(r.bodyChanged,['f']);
 assert.deepEqual(r.behaviorImpact,['f','g','main']);
 assert.deepEqual(r.interfaceImpact,[]);
 assert.deepEqual(r.fragmentChanged,['f']);
 assert.deepEqual(r.reverseDependencies,[['f',['g']],['g',['main']],['main',[]],['unused',[]]]);
 const s=new IncrementalSession();s.build(source);const warm=s.build(edited);
 assert.equal(warm.emitted,1);assert.equal(warm.code,compile(edited));assert.equal((await load(warm.code)).main(),43n);
});
test('slot permutations preserve semantics, distinguish numeric relocation and execute',async()=>{
 const s=new IncrementalSession();s.build(source);
 const permutations=[[3,0,1,2],[2,1,0,3],[1,3,2,0],[0,1,2,3]];
 let previous=source;
 for(const order of permutations){
   const current=order.map(i=>decls[i]).join(' '),r=plan(previous,current),warm=s.build(current);
   assert.deepEqual(r.bodyChanged,[]);assert.deepEqual(r.interfaceChanged,[]);assert.deepEqual(r.behaviorImpact,[]);
   assert.ok(r.fragmentChanged.length>=warm.emitted);
   assert.equal(warm.code,compile(current));assert.equal((await load(warm.code)).main(),42n);
   previous=current;
 }
});
test('call rebinding, visibility, deletions and invalid source fail closed',()=>{
 const changed=source.replace('return f()+1','return unused()+1'),a=plan(source,changed);
 assert.deepEqual(a.bodyChanged,['g']);assert.deepEqual(a.behaviorImpact,['g','main']);
 const visibility=plan(source,source.replace('fnc f()','pub fnc f()'));
 assert.deepEqual(visibility.interfaceChanged,['f']);assert.deepEqual(visibility.interfaceImpact,['f','g','main']);
 assert.deepEqual(visibility.fragmentChanged,[]);
 const deleted=plan(changed,changed.replace(decls[0],''));
 assert.deepEqual(deleted.removed,['f']);assert.deepEqual(deleted.behaviorImpact,['f']);
 assert.throws(()=>plan(source,source.replace(decls[0],'')));
 assert.throws(()=>plan(source,source.replace('return 40','return main()')));
});
test('all permutations of four declarations preserve semantic identity',()=>{
 function* perm(xs){if(!xs.length){yield [];return;}for(const x of xs)for(const tail of perm(xs.filter(y=>y!==x)))yield [x,...tail];}
 for(const order of perm(decls)){
   const r=plan(source,order.join(' '));assert.deepEqual(r.bodyChanged,[]);assert.deepEqual(r.behaviorImpact,[]);
 }
});
