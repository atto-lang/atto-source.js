import test from 'node:test';
import assert from 'node:assert/strict';
import {compile,ParsedIncrementalSession} from '../src/compiler.mjs';
const defs=['fnc f():int{return 40;}','fnc g(int x):int{return x+1;}','pub fnc main():int{return g(f())+1;}','fnc spare():int{return 5;}'];
const src=defs.join('\n');
const guest=code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
function* perm(xs){if(!xs.length){yield [];return;}for(const x of xs)for(const t of perm(xs.filter(y=>y!==x)))yield [x,...t];}
function verify(s,source,parsed,reused){
 const r=s.build(source);
 assert.equal(r.wholeModuleParse,false);assert.equal(r.parsedDeclarations,parsed);
 assert.equal(r.reusedDeclarations,reused);assert.equal(r.code,compile(source));return r;
}
test('changed body parses only one declaration, with actual guest equality',async()=>{
 const s=new ParsedIncrementalSession();verify(s,src,4,0);
 const edited=src.replace('return 40','return 41'),r=verify(s,edited,1,3);
 assert.equal(r.emitted,1);assert.equal((await guest(r.code)).main(),43n);
 verify(s,edited,0,4);
 const cold=s.build(edited,{cold:true});assert.equal(cold.parsedDeclarations,4);assert.equal(cold.code,compile(edited));
});
test('all permutations and trivia changes reuse parsed declarations',async()=>{
 const s=new ParsedIncrementalSession();verify(s,src,4,0);
 for(const order of perm(defs)){
  const text='// changed trivia\n'+order.join('\n\n');
  const r=verify(s,text,0,4);assert.equal(r.emitted,0);
  assert.equal((await guest(r.code)).main(),42n);
 }
 verify(s,'fnc extra():int{return 7;}\n'+src,1,4);
 verify(s,src,0,4);
});
test('changed global resolution is always checked and failed edits preserve memos',()=>{
 const s=new ParsedIncrementalSession();verify(s,src,4,0);
 for(const bad of [src.replace(defs[0],''),src.replace('g(int x)','g(int x,int y)'),src+'\n'+defs[0],
  src.replace('return 40;','return 40'),src+'\0',src+'\n// oreslang:checked-i64']){
  let error;try{compile(bad);}catch(e){error=e;}
  assert.ok(error,'cold must reject');
  assert.throws(()=>s.build(bad),e=>e.name===error.name&&e.message===error.message);
  verify(s,src,0,4);
 }
});
test('extended grammar falls back and does not retain stale parse state',async()=>{
 const s=new ParsedIncrementalSession();verify(s,src,4,0);
 const extended='pub fnc main():int{return Integer.rem(43,41);}';
 const a=s.build(extended);assert.equal(a.wholeModuleParse,true);assert.equal(a.code,compile(extended));
 assert.equal((await guest(a.code)).main(),2n);
 const exported='fnc main():int{return 42;} export pub fnc main;';
 const b=s.build(exported);assert.equal(b.wholeModuleParse,true);assert.equal(b.code,compile(exported));
 verify(s,src,4,0);
});
test('seeded edit sequence matches independent cold compiler',async()=>{
 const s=new ParsedIncrementalSession();verify(s,src,4,0);
 let seed=41,old=40;
 for(let i=0;i<128;i++){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;const n=seed%1000;
  const current=[...defs].map((d,j)=>j===0?d.replace('40',String(n)):d);
  if(seed&1)current.reverse();
  const r=verify(s,current.join('\n'),n===old?0:1,n===old?4:3);
  assert.equal((await guest(r.code)).main(),BigInt(n+2));old=n;
 }
});
