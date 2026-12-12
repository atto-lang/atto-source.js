import test from 'node:test';
import assert from 'node:assert/strict';
import {compile,compileUntrusted,compileScalarConsumer,IncrementalSession} from '../src/compiler.mjs';
const p=[{name:'provider',params:['x'],resultType:'int'}];
const src='fnc helper(int x):int{return provider(x)+1;} pub fnc main():int{return helper(40);}';
const load=code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
test('128 incremental consumer edits match cold artifacts and execute',async()=>{
 const s=new IncrementalSession();
 for(let i=0;i<128;i++){
  const source=src.replace('x)+1','x)+'+(i%8));
  const r=s.buildConsumer(source,p);
  const cold=compileScalarConsumer(source,p);
  assert.equal(r.moduleSource,cold.moduleSource);
  assert.deepEqual(r.publicInterface,cold.publicInterface);
  assert.deepEqual([r.emitted,r.reused],i?[1,1]:[2,0]);
  assert.equal((await load(r.moduleSource)).bindProvider([x=>x+1n]).main(),41n+BigInt(i%8));
 }
});
test('lexical renames reuse numeric fragments but regenerate public ABI',async()=>{
 const s=new IncrementalSession();s.buildConsumer(src,p);
 const renamed=src.replaceAll('helper','renamed').replaceAll('int x','int y').replace('provider(x)','provider(y)').replace('main()','answer()');
 const r=s.buildConsumer(renamed,p);
 assert.deepEqual([r.emitted,r.reused],[0,2]);
 assert.deepEqual(r.publicInterface,[{name:'answer',params:[],resultType:'int'}]);
 assert.equal(r.moduleSource,compileScalarConsumer(renamed,p).moduleSource);
 const api=(await load(r.moduleSource)).bindProvider([x=>x+1n]);
 assert.equal(api.answer(),42n);assert.equal(api.main,undefined);
});
test('revalidation, resolved call identity and profile boundaries prevent stale emission',()=>{
 const s=new IncrementalSession();s.buildConsumer(src,p);
 for(const bad of [[],[{...p[0],params:[]}],Array(1)])assert.throws(()=>s.buildConsumer(src,bad));
 assert.equal(s.buildConsumer(src,p).reused,2);
 const closed='fnc provider(int x):int{return x+1;} '+src;
 for(let i=0;i<32;i++){
  const metered=!!(i%2),source=closed.replace('x)+1','x)+'+(i%5));
  const r=s.build(source,{metered});
  assert.equal(r.code,metered?compileUntrusted(source):compile(source));
  assert.equal(r.reused,0);
 }
 assert.equal(s.buildConsumer(src,p).reused,0);
 assert.throws(()=>s.build(src,{metered:'yes'}),/invalid incremental options/);
 assert.throws(()=>s.buildConsumer(src,p,{cold:'yes'}),/invalid incremental options/);
});
test('declaration reorder relocates all validated function slots',async()=>{
 const s=new IncrementalSession();
 const a='fnc a():int{return 10;} fnc b():int{return 20;} pub fnc main():int{return a();}';
 const b='fnc b():int{return 20;} fnc a():int{return 10;} pub fnc main():int{return a();}';
 s.build(a);const r=s.build(b);
 assert.deepEqual([r.emitted,r.reused],[0,3]);assert.equal(r.code,compile(b));assert.equal((await load(r.code)).main(),10n);
});

test('all permutations, nested repeated calls, rebinding and insertion reuse templates',async()=>{
 const decls=['fnc a():int{return 10;}','fnc b():int{return 20;}','fnc add(int x,int y):int{return x+y;}','pub fnc main():int{return add(a(),add(b(),a()));}'];
 const src=decls.join(' '),s=new IncrementalSession();s.build(src);
 function* permutations(xs){if(!xs.length){yield [];return;}for(let i=0;i<xs.length;i++)for(const rest of permutations(xs.filter((_,j)=>i!==j)))yield [xs[i],...rest];}
 let count=0;
 for(const p of permutations(decls)){
   const source=p.join(' '),r=s.build(source);
   assert.deepEqual([r.emitted,r.reused],[0,4]);assert.equal(r.code,compile(source));
   assert.equal((await load(r.code)).main(),40n);count++;
 }
 assert.equal(count,24);
 const rebound=src.replace('add(b(),a())','add(a(),a())'),r=s.build(rebound);
 assert.deepEqual([r.emitted,r.reused],[0,4]);assert.equal(r.code,compile(rebound));assert.equal((await load(r.code)).main(),30n);
 const inserted='fnc z():int{return 99;} '+rebound,added=s.build(inserted);
 assert.deepEqual([added.emitted,added.reused],[1,4]);assert.equal(added.code,compile(inserted));assert.equal((await load(added.code)).main(),30n);
 const metered=s.build(inserted,{metered:true});
 assert.deepEqual([metered.emitted,metered.reused],[5,0]);assert.equal(metered.code,compileUntrusted(inserted));
});
