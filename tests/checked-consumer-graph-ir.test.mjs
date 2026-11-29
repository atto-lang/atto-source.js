import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readdirSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {compileScalarConsumer} from '../src/compiler.mjs';
import {installationDigest} from '../src/compiler-cache-identity.node.mjs';
import {makeLedgerRecord} from '../src/compiler-cache-envelope.node.mjs';
import {compileCachedCheckedScalarConsumerIR as consumer} from '../src/compiler-checked-ir-cache.node.mjs';
import {buildCachedCheckedScalarGraphIR as graph} from '../src/build-cached-scalar-graph.node.mjs';
import {buildScalarGraph} from '../src/build-scalar-graph.node.mjs';
const source='pub fnc main():int{return answer(40);}';
const providerEntries=[{name:'answer',params:['x'],resultType:'int'}];
const p={packageId:'pkg@1',publicInterface:[{name:'value',params:['x'],resultType:'int'}],imports:[{alias:'answer',exportName:'value'}]};
const unused={packageId:'other@1',publicInterface:[{name:'value',params:['x'],resultType:'int'}],imports:[{alias:'other',exportName:'value'}]};
const scope='tenant/checked-consumer-ir',master=Buffer.alloc(32,9),ledgerRecord=makeLedgerRecord(scope,1n,master),ledgerPin=createHash('sha256').update(ledgerRecord).digest();
const base={source,owner:'example@1',unit:'main.atto',scope,master,ledgerRecord,ledgerPin};
const load=code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const snap=root=>readdirSync(root).sort().map(f=>[f,readFileSync(join(root,f)).toString('hex')]);
async function scratch(fn){const root=mkdtempSync(join(tmpdir(),'atto-checked-consumer-'));try{return await fn(root)}finally{rmSync(root,{recursive:true,force:true});}}
test('checked consumer IR reuses frontend with exact ordered signatures',()=>scratch(async root=>{
 const opts={...base,root,providerEntries,expectedCompilerSha256:installationDigest('scalar')};
 const a=consumer(opts),b=consumer(opts);
 assert.deepEqual([a.frontendRuns,a.checkedIRHits,a.retained],[1,0,true]);assert.deepEqual([b.frontendRuns,b.checkedIRHits],[0,1]);
 assert.deepEqual({moduleSource:b.moduleSource,publicInterface:b.publicInterface},compileScalarConsumer(source,providerEntries));
 assert.equal((await load(b.moduleSource)).bindProvider([x=>x+2n]).main(),42n);
 const changed={...opts,providerEntries:[{...providerEntries[0],params:['y']}]},c=consumer(changed);
 assert.notEqual(c.key,a.key);assert.equal(c.frontendRuns,1);assert.equal(c.moduleSource,compileScalarConsumer(source,changed.providerEntries).moduleSource);
 const before=snap(root);for(const bad of [[],Array(1),[{...providerEntries[0],params:[]}],[{...providerEntries[0],params:['x','x']}],[{...providerEntries[0],params:[3]}]])assert.throws(()=>consumer({...opts,providerEntries:bad}));
 assert.deepEqual(snap(root),before);
}));
test('checked graph IR restarts with canonical plan and actual guest',async()=>{
 const cfg={...base,providers:[p,unused],expectedCompilerSha256:installationDigest('graph')};
 if(process.env.ATTO_CHECKED_GRAPH_CHILD){
   const opts={...cfg,root:process.env.ATTO_CHECKED_GRAPH_CHILD,providers:[unused,p]},r=graph(opts);
   assert.deepEqual([r.frontendRuns,r.checkedIRHits],[0,1]);assert.deepEqual(r.artifact,buildScalarGraph(opts));
   assert.equal((await load(r.artifact.moduleSource)).bindProvider([x=>x+2n,x=>x+2n]).main(),42n);
   console.log('CHECKED_GRAPH_CHILD_HIT');return;
 }
 await scratch(async root=>{
   const opts={...cfg,root},a=graph(opts);assert.deepEqual([a.frontendRuns,a.checkedIRHits,a.retained],[1,0,true]);
   const env={...process.env,ATTO_CHECKED_GRAPH_CHILD:root};delete env.NODE_TEST_CONTEXT;
   const child=spawnSync(process.execPath,['--test','--test-name-pattern=checked graph IR restarts',new URL(import.meta.url).pathname],{env,encoding:'utf8',timeout:60000});
   assert.equal(child.status,0,child.stdout+child.stderr);assert.match(child.stdout,/CHECKED_GRAPH_CHILD_HIT/);
   const b=graph({...opts,providers:[unused,p]});assert.equal(b.key,a.key);assert.equal(b.checkedIRHits,1);
   const c=graph({...opts,providers:[{...p,packageId:'pkg@2'},unused]});assert.notEqual(c.key,a.key);assert.equal(c.frontendRuns,1);
   const d=graph({...opts,providers:[{...p,publicInterface:[{...p.publicInterface[0],params:['y']}]},unused]});assert.notEqual(d.key,a.key);assert.equal(d.frontendRuns,1);
   const before=snap(root);
   assert.throws(()=>graph({...opts,source:source.replace('main()','then()')}));
   assert.throws(()=>graph({...opts,providers:[{...p,imports:[{alias:'answer',exportName:'missing'}]},unused]}));
   assert.deepEqual(snap(root),before);
 });
});

test('combined graph generation reuses checked IR and stable emission across restart and edit',async()=>{
 const first='fnc f(int x):int{return answer(x);} pub fnc main():int{return f(40);}';
 const second='pub fnc main():int{return f(40);} fnc f(int x):int{return answer(x);}';
 const edited=second.replace('f(40)','f(41)');
 const cfg={...base,source:first,providers:[p,unused],expectedCompilerSha256:installationDigest('graph'),fragments:true};
 const counts=r=>[r.frontendRuns,r.checkedIRHits,r.emitted,r.reused];
 if(process.env.ATTO_COMBINED_GRAPH_CHILD){
   const opts={...cfg,root:process.env.ATTO_COMBINED_GRAPH_CHILD,source:second};
   const r=graph(opts);assert.deepEqual(counts(r),[0,1,0,2]);assert.deepEqual(r.artifact,buildScalarGraph(opts));
   assert.equal((await load(r.artifact.moduleSource)).bindProvider([x=>x+2n,x=>x+2n]).main(),42n);
   console.log('COMBINED_GRAPH_RESTART');return;
 }
 await scratch(async root=>{
   const opts={...cfg,root},a=graph(opts);assert.deepEqual(counts(a),[1,0,2,0]);assert.equal(a.retained,true);
   const b=graph({...opts,source:second});assert.equal(a.key,b.key);assert.deepEqual(counts(b),[1,0,0,2]);assert.deepEqual(b.artifact,buildScalarGraph({...opts,source:second}));
   const env={...process.env,ATTO_COMBINED_GRAPH_CHILD:root};delete env.NODE_TEST_CONTEXT;
   const child=spawnSync(process.execPath,['--test','--test-name-pattern=combined graph generation',new URL(import.meta.url).pathname],{env,encoding:'utf8',timeout:60000});
   assert.equal(child.status,0,child.stdout+child.stderr);assert.match(child.stdout,/COMBINED_GRAPH_RESTART/);
   const c=graph({...opts,source:edited});assert.deepEqual(counts(c),[1,0,1,1]);assert.deepEqual(c.artifact,buildScalarGraph({...opts,source:edited}));
   assert.equal((await load(c.artifact.moduleSource)).bindProvider([x=>x+2n,x=>x+2n]).main(),43n);
   const before=snap(root);assert.throws(()=>graph({...opts,source:edited.replace('f(41)','missing(41)')}));
   assert.deepEqual(snap(root),before);assert.deepEqual(counts(graph({...opts,source:edited})),[0,1,0,2]);
   const changed=graph({...opts,source:edited,providers:[{...p,packageId:'pkg@2'},unused]});
   assert.notEqual(changed.key,c.key);assert.deepEqual(counts(changed),[1,0,2,0]);
   assert.deepEqual(counts(graph({...opts,source:edited,cold:true})),[1,0,2,0]);
 });
});

test('combined resolution memo avoids conversion on body edits, fences slot changes and verifies cycles',()=>scratch(async root=>{
 const {compileCachedCheckedScalarIR:build}=await import('../src/compiler-checked-ir-cache.node.mjs');
 const {compile}=await import('../src/compiler.mjs');
 const source='fnc f(int x):int{return x+1;} fnc g(int x):int{return f(x);} pub fnc main():int{return g(41);}';
 const opts={...base,root,source,fragments:true,expectedCompilerSha256:installationDigest('scalar')};
 const counts=r=>[r.resolvedFunctions,r.reusedResolutions,r.emitted,r.reused];
 const a=build(opts);assert.deepEqual(counts(a),[3,0,3,0]);assert.equal(a.retained,true);
 const edited=source.replace('x+1','x+2');
 const b=build({...opts,source:edited});assert.deepEqual(counts(b),[1,2,1,2]);assert.equal(b.code,compile(edited));
 assert.equal((await load(b.code)).main(),43n);
 // Only the changed declaration and caller need fresh resolution.
 const arity=edited.replace('fnc f(int x)','fnc f(int x,int y)').replace('f(x)','f(x,0)');
 const changed=build({...opts,source:arity});assert.equal(changed.reusedResolutions,1);assert.equal(changed.resolvedFunctions,2);assert.equal(changed.code,compile(arity));
 const restore=build({...opts,source:edited});assert.equal(restore.resolvedFunctions,2);assert.equal(restore.reusedResolutions,1);
 const before=snap(root);
 for(const invalid of [edited.replace('x+2','g(x)'),edited.replace('f(x)','f()'),edited.replace('x+2','unknown')]){
   assert.throws(()=>build({...opts,source:invalid}));assert.deepEqual(snap(root),before);
 }
 const reordered='pub fnc main():int{return g(41);} fnc g(int x):int{return f(x);} fnc f(int x):int{return x+2;}';
 const r=build({...opts,source:reordered});assert.deepEqual(counts(r),[0,3,0,3]);assert.equal(r.code,compile(reordered));
 const cold=build({...opts,source:reordered,cold:true});assert.deepEqual(counts(cold),[3,0,3,0]);assert.equal(cold.code,r.code);
}));

test('symbolic resolution relocates all declaration permutations and ignores unrelated additions',()=>scratch(async root=>{
 const {compileCachedCheckedScalarIR:build}=await import('../src/compiler-checked-ir-cache.node.mjs');
 const {compile}=await import('../src/compiler.mjs');
 const f='fnc f(int x):int{return x+1;}',g='fnc g(int x):int{return f(x);}',m='pub fnc main():int{return g(41);}';
 const opts={...base,root,fragments:true,expectedCompilerSha256:installationDigest('scalar')};
 const variants=[[f,g,m],[f,m,g],[g,f,m],[g,m,f],[m,f,g],[m,g,f]];
 for(const [i,parts] of variants.entries()){
   const source=parts.join(' '),r=build({...opts,source});
   assert.deepEqual([r.resolvedFunctions,r.reusedResolutions],i===0?[3,0]:[0,3]);
   assert.equal(r.code,compile(source));
   assert.equal((await load(r.code)).main(),42n);
 }
 const extra='fnc spare(int x):int{return x*2;}';
 const a=build({...opts,source:[extra,m,g,f].join(' ')});
 assert.deepEqual([a.resolvedFunctions,a.reusedResolutions],[1,3]);
 const b=build({...opts,source:[m,g,f].join(' ')});
 assert.deepEqual([b.resolvedFunctions,b.reusedResolutions],[0,3]);
 assert.equal(b.code,compile([m,g,f].join(' ')));
 const before=snap(root);
 assert.throws(()=>build({...opts,source:[m,g].join(' ')}),/unresolved identifier f/);
 assert.throws(()=>build({...opts,source:[m,g,f.replace('int x','int x,int y')].join(' ')}),/arity mismatch/);
 assert.deepEqual(snap(root),before);
}));
