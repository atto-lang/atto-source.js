import test from 'node:test';
import assert from 'node:assert/strict';
import {compile,compileUntrusted,RelocatableScalarSession} from '../src/compiler.mjs';
const decls=['fnc f():int{return 40;}','fnc g():int{return -(f()*(-1))+1;}','pub fnc main():int{return g()+1;}','fnc unused():int{return 0;}'];
const source=decls.join(' ');
const load=code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
function* perm(xs){if(!xs.length){yield [];return;}for(const x of xs)for(const tail of perm(xs.filter(y=>y!==x)))yield [x,...tail];}
test('all 24 declaration permutations relocate templates without lowering',async()=>{
 const s=new RelocatableScalarSession();
 assert.equal(s.build(source).emitted,4);
 for(const order of perm(decls)){
   const current=order.join(' '),warm=s.build(current);
   assert.equal(warm.emitted,0);assert.equal(warm.reused,4);
   assert.equal(warm.code,compile(current));
   assert.equal((await load(warm.code)).main(),42n);
 }
});
test('insertion, deletion, private body edit and failed edit preserve equivalence',async()=>{
 const s=new RelocatableScalarSession();s.build(source);
 const inserted='fnc fresh():int{return 99;} '+source;
 let warm=s.build(inserted);
 assert.equal(warm.emitted,1);assert.equal(warm.reused,4);assert.equal(warm.code,compile(inserted));
 warm=s.build(source);assert.equal(warm.emitted,0);assert.equal(warm.reused,4);
 const edited=source.replace('return 40','return 41');
 warm=s.build(edited);assert.equal(warm.emitted,1);assert.equal(warm.reused,3);
 assert.equal(warm.code,compile(edited));assert.equal((await load(warm.code)).main(),43n);
 assert.throws(()=>s.build(edited.replace('return 41','return missing()')));
 warm=s.build(edited);assert.equal(warm.emitted,0);assert.equal(warm.reused,4);
 assert.equal(warm.code,compile(edited));
 const rebound=edited.replace('f()*','unused()*');
 warm=s.build(rebound);assert.equal(warm.emitted,1);assert.equal(warm.reused,3);
 assert.equal(warm.code,compile(rebound));assert.equal((await load(warm.code)).main(),2n);
});
test('metered and trusted templates remain distinct; both match cold output',()=>{
 const s=new RelocatableScalarSession();s.build(source);
 const order=[...decls].reverse().join(' ');
 let warm=s.build(order,{metered:true});
 assert.equal(warm.emitted,4);assert.equal(warm.code,compileUntrusted(order));
 warm=s.build(source,{metered:true});assert.equal(warm.emitted,0);assert.equal(warm.code,compileUntrusted(source));
 warm=s.build(source);assert.equal(warm.emitted,4);assert.equal(warm.code,compile(source));
 warm=s.build(source,{cold:true});assert.equal(warm.emitted,4);assert.equal(warm.code,compile(source));
});
