import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {compileScalarConsumer} from '../src/compiler.mjs';
import {compileCachedScalarConsumerFragments as build,compileCachedScalarFragments as closed} from '../src/compiler-fragment-cache.node.mjs';
import {installationDigest} from '../src/compiler-cache-identity.node.mjs';
import {makeLedgerRecord} from '../src/compiler-cache-envelope.node.mjs';
import {TrustedArtifactStore} from '../src/compiler-artifact-store.node.mjs';
const master=Buffer.alloc(32,9),scope='tenant/consumer-fragments',ledgerRecord=makeLedgerRecord(scope,1n,master),ledgerPin=createHash('sha256').update(ledgerRecord).digest();
const providerEntries=[{name:'provider',params:['x'],resultType:'int'}];
const source='fnc helper(int x):int{return provider(x)+1;} pub fnc main():int{return helper(40);}';
const base={source,providerEntries,owner:'consumer@1',unit:'main.atto',master,scope,ledgerRecord,ledgerPin,expectedCompilerSha256:installationDigest('scalar')};
const load=code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
async function scratch(fn){const root=mkdtempSync(join(tmpdir(),'atto-consumer-fragment-'));try{return await fn(root)}finally{rmSync(root,{recursive:true,force:true});}}
function snapshot(root){return readdirSync(root).sort().map(name=>[name,readFileSync(join(root,name)).toString('hex')]);}
async function equivalent(opts,r,expected){
 const cold=compileScalarConsumer(opts.source,opts.providerEntries);
 assert.equal(r.moduleSource,cold.moduleSource);assert.deepEqual(r.publicInterface,cold.publicInterface);
 const guest=(await load(r.moduleSource)).bindProvider(opts.providerEntries.map(()=>x=>x+1n));
 assert.equal(guest[r.publicInterface[0].name](),expected);
}
test('consumer restart and precise body edits',async()=>{
 if(process.env.ATTO_CONSUMER_FRAGMENT_CHILD){
   const opts={...base,root:process.env.ATTO_CONSUMER_FRAGMENT_CHILD},r=build(opts);
   assert.deepEqual([r.emitted,r.reused],[0,2]);await equivalent(opts,r,42n);console.log('CONSUMER_FRAGMENT_CHILD_HITS');return;
 }
 await scratch(async root=>{
   const opts={...base,root},a=build(opts);assert.deepEqual([a.emitted,a.reused,a.retained],[2,0,true]);await equivalent(opts,a,42n);
   const env={...process.env,ATTO_CONSUMER_FRAGMENT_CHILD:root};delete env.NODE_TEST_CONTEXT;
   const child=spawnSync(process.execPath,['--test','--test-name-pattern=consumer restart',new URL(import.meta.url).pathname],{env,encoding:'utf8',timeout:60000});
   assert.equal(child.status,0,child.stdout+child.stderr);assert.match(child.stdout,/CONSUMER_FRAGMENT_CHILD_HITS/);
   for(let i=2;i<=33;i++){
     const edit={...opts,source:source.replace('x)+1','x)+'+i)},r=build(edit);
     assert.equal(r.key,a.key);assert.deepEqual([r.emitted,r.reused],[1,1]);await equivalent(edit,r,41n+BigInt(i));
   }
   const renamed={...opts,source:source.replace('x)+1','x)+33').replace('main()','answer()')},r=build(renamed);
   assert.deepEqual([r.emitted,r.reused],[0,2]);await equivalent(renamed,r,74n);
 });
});
test('provider ABI changes, closed profile and failed admission',()=>scratch(async root=>{
 const opts={...base,root},a=build(opts),before=snapshot(root);
 for(const bad of [[],Array(1),[{...providerEntries[0],params:[]}]]){
   assert.throws(()=>build({...opts,providerEntries:bad}));assert.deepEqual(snapshot(root),before);
 }
 assert.throws(()=>build({...opts,source:source.replace('provider(x)','missing(x)')}));
 assert.throws(()=>build({...opts,metered:true}),/invalid consumer/);
 assert.deepEqual(snapshot(root),before);
 assert.equal(build(opts).reused,2);
 const changed={...opts,providerEntries:[{...providerEntries[0],params:['renamed']}]},b=build(changed);
 assert.notEqual(b.key,a.key);assert.deepEqual([b.emitted,b.reused],[2,0]);await equivalent(changed,b,42n);
 const c=closed({...opts,source:'fnc provider(int x):int{return x+1;} '+source});
 assert.notEqual(c.key,a.key);assert.equal(c.reused,0);
 const ordered={...opts,providerEntries:[{name:'unused',params:['x'],resultType:'int'},...providerEntries]},d=build(ordered);
 assert.notEqual(d.key,a.key);assert.deepEqual([d.emitted,d.reused],[2,0]);await equivalent(ordered,d,42n);
}));

test('authenticated empty consumer fragment is rejected without publication; cold repair executes',()=>scratch(async root=>{
 const opts={...base,root},a=build(opts);
 const store=new TrustedArtifactStore(root),auth=[scope,ledgerRecord,ledgerPin,master];
 const entries=JSON.parse(store.load(a.key,...auth).toString('utf8'));
 assert.equal(entries.length,2);
 entries[0][1]='';
 store.publish(a.key,Buffer.from(JSON.stringify(entries)),...auth);
 const before=snapshot(root);
 assert.throws(()=>build(opts),/E_CACHE_FRAGMENT: invalid entry/);
 assert.deepEqual(snapshot(root),before);
 const repaired=build({...opts,cold:true});
 assert.deepEqual([repaired.emitted,repaired.reused],[2,0]);
 await equivalent(opts,repaired,42n);
 const warm=build(opts);assert.deepEqual([warm.emitted,warm.reused],[0,2]);
 await equivalent(opts,warm,42n);
}));
