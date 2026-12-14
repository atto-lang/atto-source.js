import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {buildCachedScalarGraphFragments as build,buildCachedScalarGraph as whole,scalarGraphCompilerClosureSha256} from '../src/build-cached-scalar-graph.node.mjs';
import {buildScalarGraph} from '../src/build-scalar-graph.node.mjs';
import {makeLedgerRecord} from '../src/compiler-cache-envelope.node.mjs';
const source='fnc helper(int x):int{return answer(x)+1;} pub fnc main():int{return helper(40);}';
const p={packageId:'pkg@1',publicInterface:[{name:'value',params:['x'],resultType:'int'}],imports:[{alias:'answer',exportName:'value'}]};
const unused={packageId:'other@1',publicInterface:[{name:'value',params:['x'],resultType:'int'}],imports:[{alias:'other',exportName:'value'}]};
const scope='tenant/graph-fragments',master=Buffer.alloc(32,8),ledgerRecord=makeLedgerRecord(scope,1n,master);
const ledgerPin=createHash('sha256').update(ledgerRecord).digest();
const base={source,providers:[p,unused],scope,master,ledgerRecord,ledgerPin,owner:'example@1',unit:'main.atto',expectedCompilerSha256:scalarGraphCompilerClosureSha256()};
const snap=root=>readdirSync(root).sort().map(f=>[f,readFileSync(join(root,f)).toString('hex')]);
async function check(opts,r,value){
 assert.deepEqual(r.artifact,buildScalarGraph({source:opts.source,providers:opts.providers}));
 const m=await import('data:text/javascript;base64,'+Buffer.from(r.artifact.moduleSource).toString('base64'));
 assert.equal(m.bindProvider([x=>x+1n,x=>x+1n]).main(),value);
}
async function scratch(fn){const root=mkdtempSync(join(tmpdir(),'atto-graph-fragment-'));try{return await fn(root)}finally{rmSync(root,{recursive:true,force:true});}}
test('verified package graph fragments survive process restart and precise edits',async()=>{
 if(process.env.ATTO_GRAPH_FRAGMENT_CHILD){
   const opts={...base,root:process.env.ATTO_GRAPH_FRAGMENT_CHILD},r=build(opts);
   assert.deepEqual([r.emitted,r.reused],[0,2]);await check(opts,r,42n);console.log('GRAPH_FRAGMENT_CHILD_HITS');return;
 }
 await scratch(async root=>{
   const opts={...base,root},a=build(opts);assert.deepEqual([a.emitted,a.reused,a.retained],[2,0,true]);await check(opts,a,42n);
   const env={...process.env,ATTO_GRAPH_FRAGMENT_CHILD:root};delete env.NODE_TEST_CONTEXT;
   const child=spawnSync(process.execPath,['--test','--test-name-pattern=verified package graph',new URL(import.meta.url).pathname],{env,encoding:'utf8',timeout:60000});
   assert.equal(child.status,0,child.stdout+child.stderr);assert.match(child.stdout,/GRAPH_FRAGMENT_CHILD_HITS/);
   const reordered={...opts,providers:[unused,p]},b=build(reordered);assert.equal(b.key,a.key);assert.equal(b.reused,2);await check(reordered,b,42n);
   for(let i=2;i<=17;i++){
     const edit={...opts,source:source.replace('x)+1','x)+'+i)},r=build(edit);
     assert.equal(r.key,a.key);assert.deepEqual([r.emitted,r.reused],[1,1]);await check(edit,r,41n+BigInt(i));
   }
 });
});
test('graph authority identity and failure rollback',()=>scratch(async root=>{
 const opts={...base,root},a=build(opts),before=snap(root);
 assert.throws(()=>build({...opts,source:source.replace('answer(x)','missing(x)')}));
 assert.throws(()=>build({...opts,providers:[{...p,imports:[{alias:'answer',exportName:'missing'}]},unused]}));
 assert.throws(()=>build({...opts,expectedCompilerSha256:'0'.repeat(64)}));
 assert.throws(()=>build({...opts,cold:'yes'}));
 assert.deepEqual(snap(root),before);
 assert.equal(build(opts).reused,2);
 // Public interface admission occurs during manifest assembly, before writing.
 assert.throws(()=>build({...opts,source:source.replace('main()','then()')}));
 assert.deepEqual(snap(root),before);
 const changed={...opts,providers:[{...p,packageId:'pkg@2'},unused]},b=build(changed);
 assert.notEqual(a.key,b.key);assert.deepEqual([b.emitted,b.reused],[2,0]);await check(changed,b,42n);
 const c=whole(opts);assert.notEqual(c.key,a.key);assert.deepEqual(c.artifact,a.artifact);
}));
