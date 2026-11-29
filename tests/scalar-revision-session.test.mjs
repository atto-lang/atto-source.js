import test from 'node:test';
import assert from 'node:assert/strict';
import {compile,RevisionIncrementalSession} from '../src/compiler.mjs';
const src='fnc f():int{return 40;} pub fnc main():int{return f()+2;}';
const guest=code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
test('exact successful revisions avoid frontend and relocation',async()=>{
 const s=new RevisionIncrementalSession(), first=s.build(src);
 assert.equal(first.frontendRuns,1);assert.equal(first.relocationRuns,1);
 assert.equal(first.exactRevisionHit,false);assert.equal(first.emitted,2);
 const hits=[];
 for(let i=0;i<100;i++){
  const hit=s.build(src);hits.push(hit);
  assert.equal(hit.frontendRuns,0);assert.equal(hit.relocationRuns,0);
  assert.equal(hit.exactRevisionHit,true);assert.equal(hit.emitted,0);
  assert.equal(hit.reused,2);assert.equal(hit.code,compile(src));
 }
 hits[0].code='mutated';hits[0].reused=99;
 assert.equal(s.build(src).code,first.code);assert.equal(s.build(src).reused,2);
 assert.equal((await guest(first.code)).main(),42n);
});
test('any text change rechecks even with unchanged semantic templates',async()=>{
 const s=new RevisionIncrementalSession();s.build(src);
 const changed='// whitespace and comment\n'+src;
 const comment=s.build(changed);
 assert.equal(comment.frontendRuns,1);assert.equal(comment.relocationRuns,1);
 assert.equal(comment.exactRevisionHit,false);assert.equal(comment.emitted,0);
 assert.equal(comment.code,compile(changed));
 const edit=changed.replace('return 40','return 41'), result=s.build(edit);
 assert.equal(result.frontendRuns,1);assert.equal(result.emitted,1);
 assert.equal(result.code,compile(edit));assert.equal((await guest(result.code)).main(),43n);
 assert.equal(s.build(edit).frontendRuns,0);
 assert.equal(s.build(src).frontendRuns,1);
});
test('failed edits and invalid options never replace committed revision',()=>{
 const s=new RevisionIncrementalSession();const first=s.build(src);
 for(const bad of [src.replace('f()+2','missing()+2'),src+'\0',new String(src),null,{}]){
  assert.throws(()=>s.build(bad));const hit=s.build(src);
  assert.equal(hit.exactRevisionHit,true);assert.equal(hit.code,first.code);
 }
 assert.throws(()=>s.build(src,{cold:1}));
 assert.equal(s.build(src).frontendRuns,0);
 const cold=s.build(src,{cold:true});
 assert.equal(cold.frontendRuns,1);assert.equal(cold.emitted,2);
 assert.equal(cold.exactRevisionHit,false);assert.equal(cold.code,first.code);
 assert.equal(s.build(src).frontendRuns,0);
});
test('sessions do not share validation state',()=>{
 const a=new RevisionIncrementalSession(), b=new RevisionIncrementalSession();
 a.build(src);assert.equal(a.build(src).frontendRuns,0);
 assert.equal(b.build(src).frontendRuns,1);assert.equal(b.build(src).frontendRuns,0);
});
