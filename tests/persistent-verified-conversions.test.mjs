import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {compile,compileUntrusted} from '../src/compiler.mjs';
import {compileCachedSemanticScalar as build,compileCachedRelocatableScalarFragments as fragments} from '../src/compiler-fragment-cache.node.mjs';
import {installationDigest} from '../src/compiler-cache-identity.node.mjs';
import {makeLedgerRecord} from '../src/compiler-cache-envelope.node.mjs';
import {TrustedArtifactStore} from '../src/compiler-artifact-store.node.mjs';
const master=Buffer.alloc(32,7),scope='tenant/semantic',ledgerRecord=makeLedgerRecord(scope,1n,master),ledgerPin=createHash('sha256').update(ledgerRecord).digest();
const auth=[scope,ledgerRecord,ledgerPin,master];
const decls=['fnc f(int x):int{return x+39;}','fnc g():int{return f(1)+1;}','pub fnc main():int{return g()+1;}','fnc unused():int{return 0;}'];
const source=decls.join(' '),reversed=[...decls].reverse().join(' ');
const base={source,owner:'workspace:shop',unit:'main.atto',master,scope,ledgerRecord,ledgerPin,expectedCompilerSha256:installationDigest('scalar')};
const load=code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
async function scratch(fn){const root=mkdtempSync(join(tmpdir(),'atto-semantic-'));try{return await fn(root)}finally{rmSync(root,{recursive:true,force:true});}}
function same(options){
 const r=build(options);
 assert.equal(r.code,options.metered?compileUntrusted(options.source):compile(options.source));
 return r;
}
test('verified symbolic conversions persist across process restart and reordering',async()=>{
 if(process.env.ATTO_CONVERSION_CHILD){
   const r=same({...base,root:process.env.ATTO_CONVERSION_CHILD,source:reversed});
   assert.deepEqual([r.converted,r.conversionReused,r.retained],[0,4,true]);
   assert.equal((await load(r.code)).main(),42n);
   console.log('CONVERSION_CHILD_4_HITS');return;
 }
 await scratch(async root=>{
   const opts={...base,root},a=same(opts);
   assert.deepEqual([a.converted,a.conversionReused,a.retained],[4,0,true]);
   const env={...process.env,ATTO_CONVERSION_CHILD:root};delete env.NODE_TEST_CONTEXT;
   const child=spawnSync(process.execPath,['--test','--test-name-pattern=verified symbolic conversions persist',new URL(import.meta.url).pathname],{env,encoding:'utf8',timeout:60000});
   assert.equal(child.status,0,child.stdout+child.stderr);assert.match(child.stdout,/CONVERSION_CHILD_4_HITS/);
   const edited=reversed.replace('x+39','x+40'),b=same({...opts,source:edited});
   assert.deepEqual([b.converted,b.conversionReused],[1,3]);
   assert.equal((await load(b.code)).main(),43n);
   const file=join(root,'slot-'+b.key[0]),before=readFileSync(file);
   for(const invalid of [edited.replace('int x','int x,int z'),edited.replace('f(1)','missing(1)'),edited.replace('x+40','main()')]){
     let message;try{compile(invalid)}catch(e){message=e.message}
     assert.ok(message);assert.throws(()=>build({...opts,source:invalid}),e=>e.message===message);
     assert.deepEqual(readFileSync(file),before);
   }
   const cold=same({...opts,source:edited,cold:true});
   assert.deepEqual([cold.converted,cold.conversionReused],[4,0]);
 });
});
test('stale symbolic data is not semantic authority even when authenticated',async()=>scratch(async root=>{
 const opts={...base,root},a=same(opts),store=new TrustedArtifactStore(root);
 const bytes=store.load(a.key,...auth);
 const entries=JSON.parse(bytes.toString('utf8'));
 const f=entries.find(x=>x[0]==='f');
 assert.equal(f[2].kind,'binary');
 // A stale compiler-produced value cannot replace current parsed semantics.
 f[2].right.value='99';
 store.publish(a.key,Buffer.from(JSON.stringify(entries)),...auth);
 const repaired=same(opts);
 assert.deepEqual([repaired.converted,repaired.conversionReused],[1,3]);
 assert.equal((await load(repaired.code)).main(),42n);
 assert.deepEqual([same(opts).converted,same(opts).conversionReused],[0,4]);
}));
test('conversion snapshots and emitted templates are distinct domains and profiles',()=>scratch(root=>{
 const opts={...base,root},a=same(opts),b=fragments(opts),c=same({...opts,metered:true});
 assert.equal(new Set([a.key,b.key,c.key]).size,3);
 assert.deepEqual([c.converted,c.conversionReused],[4,0]);
 assert.equal(same({...opts,metered:true}).conversionReused,4);
 assert.notEqual(same({...opts,owner:'workspace:other'}).key,a.key);
 assert.notEqual(same({...opts,unit:'other.atto'}).key,a.key);
}));
test('restored nested call expressions and rebinding use the current target and parameter relation',async()=>scratch(async root=>{
 const opts={...base,root,source:'fnc f(int x):int{return x+1;} fnc g(int x,int y):int{return x*10+y;} pub fnc main():int{return g(f(1),f(f(2)));}'};
 same(opts);const r=same(opts);assert.equal(r.conversionReused,3);
 assert.equal((await load(r.code)).main(),24n);
 const changed=opts.source.replace('int x):','int y):').replace('return x+1','return y+1');
 const q=same({...opts,source:changed});assert.deepEqual([q.converted,q.conversionReused],[1,2]);
 assert.equal((await load(q.code)).main(),24n);
}));
