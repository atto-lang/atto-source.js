import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {readdirSync,readFileSync} from 'node:fs';
import {compile,compileUntrusted,compileScalarConsumer,IncrementalSession} from '../src/compiler.mjs';
import {compileCachedScalarFragments as build,compileCachedScalarConsumerFragments as consumer} from '../src/compiler-fragment-cache.node.mjs';
import {installationDigest} from '../src/compiler-cache-identity.node.mjs';
import {makeLedgerRecord} from '../src/compiler-cache-envelope.node.mjs';
import {buildCachedScalarGraphFragments as graph} from '../src/build-cached-scalar-graph.node.mjs';
import {buildScalarGraph} from '../src/build-scalar-graph.node.mjs';
const a='fnc a():int{return 10;} fnc b():int{return 20;} pub fnc main():int{return a()+b();}';
const b='pub fnc main():int{return a()+b();} fnc b():int{return 20;} fnc a():int{return 10;}';
const load=code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const scope='tenant/stable',master=Buffer.alloc(32,3),ledgerRecord=makeLedgerRecord(scope,1n,master),ledgerPin=createHash('sha256').update(ledgerRecord).digest();
const base={owner:'pkg@1',unit:'main.atto',scope,master,ledgerRecord,ledgerPin,stable:true,expectedCompilerSha256:installationDigest('scalar')};
test('stable declaration relocations preserve exact cold bytes after reorder, insertion, deletion and retarget',async()=>{
 const s=new IncrementalSession(),first=s.build(a,{stable:true});assert.deepEqual([first.emitted,first.reused],[3,0]);
 for(const [source,counts,value] of [[b,[0,3],30n],['fnc extra():int{return 1;} '+b,[1,3],30n],[b,[0,3],30n],[b.replace('a()+b()','b()+b()'),[1,2],40n]]){
   const r=s.build(source,{stable:true});assert.deepEqual([r.emitted,r.reused],counts);assert.equal(r.code,compile(source));assert.equal((await load(r.code)).main(),value);
 }
 assert.throws(()=>s.build(b.replace('a()+b()','missing()'),{stable:true}));
 assert.equal(s.build(b.replace('a()+b()','b()+b()'),{stable:true}).reused,3);
 const m=s.build(b,{stable:true,metered:true});assert.equal(m.reused,0);assert.equal(m.code,compileUntrusted(b));
 assert.equal(s.build(b).reused,0);
});
test('persistent stable closed and consumer generations relocate current slots',async()=>{
 const root=mkdtempSync(join(tmpdir(),'atto-stable-fragment-'));
 try{
  const opts={...base,root,source:a},x=build(opts),y=build({...opts,source:b});
  assert.deepEqual([y.emitted,y.reused],[0,3]);assert.equal(y.key,x.key);assert.equal(y.code,compile(b));assert.equal((await load(y.code)).main(),30n);
  const ordinary=build({...opts,stable:false});assert.notEqual(ordinary.key,x.key);assert.equal(ordinary.reused,0);
  const providerEntries=[{name:'provider',params:['x'],resultType:'int'}];
  const source='fnc a(int x):int{return provider(x);} pub fnc main():int{return a(41);}';
  const reordered='pub fnc main():int{return a(41);} fnc a(int x):int{return provider(x);}';
  const c={...base,root,source,providerEntries};consumer(c);
  const r=consumer({...c,source:reordered});assert.deepEqual([r.emitted,r.reused],[0,2]);
  assert.equal(r.moduleSource,compileScalarConsumer(reordered,providerEntries).moduleSource);
  assert.equal((await load(r.moduleSource)).bindProvider([x=>x+1n]).main(),42n);
  const providers=[{packageId:'provider@1',publicInterface:[{name:'value',params:['x'],resultType:'int'}],imports:[{alias:'provider',exportName:'value'}]}];
  const g={...base,root,source,providers,expectedCompilerSha256:installationDigest('graph')};graph(g);
  const z=graph({...g,source:reordered});assert.deepEqual([z.emitted,z.reused],[0,2]);assert.deepEqual(z.artifact,buildScalarGraph({source:reordered,providers}));
  assert.equal((await load(z.artifact.moduleSource)).bindProvider([x=>x+1n]).main(),42n);
 }finally{rmSync(root,{recursive:true,force:true});}
});
test('stable mode rejects nonboolean options and retains legacy defaults',()=>{
 const s=new IncrementalSession();assert.throws(()=>s.build(a,{stable:'yes'}));s.build(a);const r=s.build(b);assert.deepEqual([r.emitted,r.reused],[2,1]);assert.equal(r.code,compile(b));
});

test('stable graph fragment generation survives independent process with relocated slots',async()=>{
 const providerEntries=[{name:'provider',params:['x'],resultType:'int'}];
 const providers=[{packageId:'provider@1',publicInterface:[{name:'value',params:['x'],resultType:'int'}],imports:[{alias:'provider',exportName:'value'}]}];
 const source='fnc a(int x):int{return provider(x);} pub fnc main():int{return a(41);}';
 const reordered='pub fnc main():int{return a(41);} fnc a(int x):int{return provider(x);}';
 const config={...base,providers,expectedCompilerSha256:installationDigest('graph')};
 const childRoot=process.env.ATTO_STABLE_GRAPH_CHILD;
 if(childRoot){
   const r=graph({...config,root:childRoot,source:reordered});
   assert.deepEqual([r.emitted,r.reused],[0,2]);
   assert.deepEqual(r.artifact,buildScalarGraph({source:reordered,providers}));
   assert.equal((await load(r.artifact.moduleSource)).bindProvider([x=>x+1n]).main(),42n);
   console.log('STABLE_GRAPH_RESTART_RELOCATED');return;
 }
 const root=mkdtempSync(join(tmpdir(),'atto-stable-restart-'));
 try{
   const x=graph({...config,root,source});assert.deepEqual([x.emitted,x.reused],[2,0]);
   const env={...process.env,ATTO_STABLE_GRAPH_CHILD:root};delete env.NODE_TEST_CONTEXT;
   const p=spawnSync(process.execPath,['--test','--test-name-pattern=stable graph fragment generation',new URL(import.meta.url).pathname],{env,encoding:'utf8',timeout:60000});
   assert.equal(p.status,0,p.stdout+p.stderr);assert.match(p.stdout,/STABLE_GRAPH_RESTART_RELOCATED/);
   const before=readdirSync(root).sort().map(f=>[f,readFileSync(join(root,f)).toString('hex')]);
   assert.throws(()=>graph({...config,root,source:reordered.replace('a(41)','missing(41)')}));
   assert.deepEqual(readdirSync(root).sort().map(f=>[f,readFileSync(join(root,f)).toString('hex')]),before);
   const again=graph({...config,root,source});assert.deepEqual([again.emitted,again.reused],[0,2]);assert.deepEqual(again.artifact,x.artifact);
 }finally{rmSync(root,{recursive:true,force:true});}
});
// Independent exhaustive four-declaration reorder/edit/rollback differential gate.
test('every four-declaration order pair preserves stable fragments and guest outcomes',async()=>{
 const defs={a:'fnc a():int{return 10;}',b:'fnc b():int{return 20;}',c:'fnc c():int{return a()+b();}',main:'pub fnc main():int{return c();}'};
 function* perms(a){if(!a.length){yield [];return;}for(let i=0;i<a.length;i++)for(const p of perms(a.filter((_,j)=>i!==j)))yield [a[i],...p];}
 const orders=[...perms(Object.keys(defs))];
 const src=(order,d)=>order.map(x=>d[x]).join(' ');
 const execute=async code=>(await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))).main();
 let transitions=0,edits=0,checks=0;
 for(const a of orders)for(const b of orders){const s=new IncrementalSession();s.build(src(a,defs),{stable:true});
 const reorder=s.build(src(b,defs),{stable:true});assert.equal(reorder.code,compile(src(b,defs)));assert.equal(await execute(reorder.code),30n);assert.deepEqual([reorder.emitted,reorder.reused],[0,4]);transitions++;checks++;
 for(const [d,expected] of [[{...defs,a:'fnc a():int{return 11;}'},31n],[{...defs,c:'fnc c():int{return b()+b();}'},40n],[defs,30n]]){const text=src(b,d),out=s.build(text,{stable:true});assert.equal(out.code,compile(text));assert.equal(await execute(out.code),expected);edits++;checks++;}
 assert.throws(()=>s.build(src(b,{...defs,c:'fnc c():int{return absent();}'}),{stable:true}));
 const recovered=s.build(src(b,defs),{stable:true});assert.deepEqual([recovered.emitted,recovered.reused],[0,4]);assert.equal(recovered.code,compile(src(b,defs)));checks++;}
 console.log(JSON.stringify({transitions,edits,checks,scope:'actual JS guest, stable scalar subset only'}));
 
 assert.deepEqual({transitions,edits,checks},{transitions:576,edits:1728,checks:2880});

});
