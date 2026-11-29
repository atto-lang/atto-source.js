import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {compile,compileUntrusted} from '../src/compiler.mjs';
import {compilePersistentScalarFragments as build} from '../src/compile-persistent-scalar-fragments.node.mjs';
import {installationDigest} from '../src/compiler-cache-identity.node.mjs';
import {makeLedgerRecord} from '../src/compiler-cache-envelope.node.mjs';
import {TrustedArtifactStore} from '../src/compiler-artifact-store.node.mjs';
const master=Buffer.alloc(32,7),scope='tenant/fragments',ledgerRecord=makeLedgerRecord(scope,1n,master);
const ledgerPin=createHash('sha256').update(ledgerRecord).digest();
const source='fnc helper(int x):int{return x+1;} pub fnc main():int{return helper(41);}';
const edited=source.replace('x+1','x+2');
const opts={source,owner:'test',unit:'main.atto',expectedCompilerSha256:installationDigest('scalar'),scope,ledgerRecord,ledgerPin,master};
const run=async code=>(await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))).main();
async function scratch(fn){const root=mkdtempSync(join(tmpdir(),'atto-fragments-'));try{await fn(root)}finally{rmSync(root,{recursive:true,force:true})}}
test('actual compiler fragment reuse survives process restart',async()=>{
 const child=process.env.ATTO_FRAGMENT_CHILD;
 if(child){
  const r=build({...opts,root:child,source:edited});
  assert.deepEqual([r.emitted,r.reused],[1,1]);
  assert.equal(r.code,compile(edited));assert.equal(await run(r.code),43n);
  console.log('ATTO_FRAGMENT_CHILD_PARTIAL_HIT');return;
 }
 await scratch(async root=>{
  const a=build({...opts,root});assert.deepEqual([a.emitted,a.reused],[2,0]);
  assert.equal(a.code,compile(source));assert.equal(await run(a.code),42n);
  const env={...process.env,ATTO_FRAGMENT_CHILD:root};delete env.NODE_TEST_CONTEXT;
  const p=spawnSync(process.execPath,['--test','--test-name-pattern=actual compiler fragment reuse',new URL(import.meta.url).pathname],{env,encoding:'utf8',timeout:60000});
  assert.equal(p.status,0,p.stdout+p.stderr);assert.match(p.stdout,/ATTO_FRAGMENT_CHILD_PARTIAL_HIT/);
  const b=build({...opts,root,source:edited});assert.equal(b.key,a.key);
  assert.deepEqual([b.emitted,b.reused],[0,2]);assert.equal(b.code,compile(edited));
  const c=build({...opts,root,source:edited,cold:true});assert.deepEqual([c.emitted,c.reused],[2,0]);assert.equal(c.code,b.code);
 });
});
test('authenticated memo revalidation and tamper rejection preserve last generation',()=>scratch(async root=>{
 const a=build({...opts,root}),path=join(root,'slot-'+a.key[0]),before=readFileSync(path);
 assert.throws(()=>build({...opts,root,source:source.replace('helper(41)','missing(41)')}));
 assert.deepEqual(readFileSync(path),before);
 const tampered=Buffer.from(before);tampered[112]^=1;writeFileSync(path,tampered);
 assert.throws(()=>build({...opts,root}),/E_CACHE_RECEIPT/);assert.deepEqual(readFileSync(path),tampered);
 writeFileSync(path,before);
 const nextRecord=makeLedgerRecord(scope,2n,master),nextPin=createHash('sha256').update(nextRecord).digest();
 assert.throws(()=>build({...opts,root,ledgerRecord:nextRecord,ledgerPin:nextPin}),/E_CACHE_RECEIPT/);
 assert.deepEqual(readFileSync(path),before);
 assert.throws(()=>build({...opts,root,cold:true,ledgerPin:Buffer.alloc(32)}),/E_CACHE_LEDGER/);
 assert.throws(()=>build({...opts,root,expectedCompilerSha256:'0'.repeat(64)}),/installation digest mismatch/);
 assert.equal(build({...opts,root}).reused,2);
}));
test('authenticated malformed memo denied, profile changes never reuse closed code',()=>scratch(async root=>{
 const a=build({...opts,root}),s=new TrustedArtifactStore(root);
 for(const payload of ['{"version":1,"version":1,"entries":[]}','{"version":1,"entries":[["k","v"],["k","evil"]]}','{"version":1,"entries":[[1,"v"]]}']){
  s.publish(a.key,Buffer.from(payload),scope,ledgerRecord,ledgerPin,master);
  assert.throws(()=>build({...opts,root}),/duplicate JSON|invalid authenticated memo/);
 }
 const recovered=build({...opts,root,cold:true});assert.equal(recovered.code,a.code);
 const metered=build({...opts,root,metered:true});assert.notEqual(metered.key,a.key);
 assert.deepEqual([metered.emitted,metered.reused],[2,0]);assert.equal(metered.code,compileUntrusted(source));
 assert.equal(build({...opts,root,metered:true}).reused,2);
}));
test('64 function-body edits preserve cold output and one unchanged fragment',()=>scratch(async root=>{
 for(let i=0;i<64;i++){
  const input=source.replace('x+1','x+'+(i%8)),r=build({...opts,root,source:input});
  assert.equal(r.code,compile(input));assert.deepEqual([r.emitted,r.reused],i?[1,1]:[2,0]);
  assert.equal(await run(r.code),41n+BigInt(i%8));
 }
}));
