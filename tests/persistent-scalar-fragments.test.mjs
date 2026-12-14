import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {compile,compileUntrusted} from '../src/compiler.mjs';
import {compileCachedScalarFragments as build} from '../src/compiler-fragment-cache.node.mjs';
import {installationDigest} from '../src/compiler-cache-identity.node.mjs';
import {makeLedgerRecord} from '../src/compiler-cache-envelope.node.mjs';
import {TrustedArtifactStore} from '../src/compiler-artifact-store.node.mjs';
const master=Buffer.alloc(32,7),scope='tenant/fragments',ledgerRecord=makeLedgerRecord(scope,1n,master),ledgerPin=createHash('sha256').update(ledgerRecord).digest();
const source=Array.from({length:63},(_,i)=>'fnc helper_'+i+'(int x):int{return x+'+i+';}').join('\n')+'\npub fnc main():int{return helper_41(1);}';
const base={source,owner:'example@1',unit:'main.atto',master,scope,ledgerRecord,ledgerPin,expectedCompilerSha256:installationDigest('scalar')};
const auth=[scope,ledgerRecord,ledgerPin,master];
const load=code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
async function scratch(fn){const root=mkdtempSync(join(tmpdir(),'atto-fragment-'));try{return await fn(root)}finally{rmSync(root,{recursive:true,force:true});}}
test('64 fragments persist across process restart and one edit emits only one',async()=>{
 if(process.env.ATTO_FRAGMENT_CHILD){
   const r=build({...base,root:process.env.ATTO_FRAGMENT_CHILD});
   assert.deepEqual([r.emitted,r.reused],[0,64]);assert.equal((await load(r.code)).main(),42n);console.log('FRAGMENT_CHILD_64_HITS');return;
 }
 await scratch(async root=>{
   const opts={...base,root},a=build(opts);
   assert.deepEqual([a.emitted,a.reused,a.retained],[64,0,true]);
   assert.equal(a.code,compile(source));assert.equal((await load(a.code)).main(),42n);
   const file=join(root,'slot-'+a.key[0]),before=readFileSync(file),inode=statSync(file,{bigint:true}).ino;
   const b=build(opts);assert.deepEqual([b.emitted,b.reused],[0,64]);assert.equal(statSync(file,{bigint:true}).ino,inode);
   const env={...process.env,ATTO_FRAGMENT_CHILD:root};delete env.NODE_TEST_CONTEXT;
   const child=spawnSync(process.execPath,['--test','--test-name-pattern=64 fragments',new URL(import.meta.url).pathname],{env,encoding:'utf8',timeout:60000});
   assert.equal(child.status,0,child.stdout+child.stderr);assert.match(child.stdout,/FRAGMENT_CHILD_64_HITS/);
   assert.throws(()=>build({...opts,source:source.replace('helper_41(1)','missing(1)')}));
   assert.deepEqual(readFileSync(file),before);
   const edited=source.replace('x+41;','x+42;'),c=build({...opts,source:edited});
   // The x+42 template already exists in helper_42; relocation may share it.
   assert.equal(c.key,a.key);assert.deepEqual([c.emitted,c.reused],[0,64]);
   assert.equal(c.code,compile(edited));assert.equal((await load(c.code)).main(),43n);
   const renamed=edited.replaceAll('helper_41','renamed').replaceAll('int x','int z').replaceAll('return x+','return z+');
   const d=build({...opts,source:renamed});assert.deepEqual([d.emitted,d.reused],[0,64]);assert.equal(d.code,compile(renamed));
   assert.equal(build({...opts,source:renamed,cold:true}).code,d.code);
   // A genuinely new body shape must still cause exactly one miss.
   const uniqueOne=renamed.replace('fnc renamed(int z):int{return z+42;}','fnc renamed(int z):int{return z+1001;}');
   assert.notEqual(uniqueOne,renamed);
   const e=build({...opts,source:uniqueOne});assert.deepEqual([e.emitted,e.reused],[1,63]);
   assert.equal(e.code,compile(uniqueOne));assert.equal((await load(e.code)).main(),1002n);
 });
});
test('tampered or malformed authenticated generations are denied, explicit cold rebuild repairs',()=>scratch(root=>{
 const opts={...base,root},a=build(opts),file=join(root,'slot-'+a.key[0]),bytes=readFileSync(file);
 bytes[112]^=1;writeFileSync(file,bytes);assert.throws(()=>build(opts),/E_CACHE_RECEIPT/);
 assert.equal(build({...opts,cold:true}).code,a.code);
 const store=new TrustedArtifactStore(root);
 for(const bad of ['[["x","a"],["x","b"]]','[1]','{"x":"y","x":"z"}',JSON.stringify(Array.from({length:513},(_,i)=>[String(i),'x']))]){
   store.publish(a.key,Buffer.from(bad),...auth);assert.throws(()=>build(opts),/invalid|duplicate/);
 }
 assert.equal(build({...opts,cold:true}).code,a.code);
}));
test('metering, current installation, owner and epoch separate persistent identities',()=>scratch(root=>{
 const opts={...base,root},a=build(opts),b=build({...opts,metered:true});
 assert.notEqual(a.key,b.key);assert.equal(b.emitted,64);assert.equal(b.code,compileUntrusted(source));
 assert.throws(()=>build({...opts,expectedCompilerSha256:'0'.repeat(64)}),/installation digest mismatch/);
 assert.throws(()=>build({...opts,ledgerPin:Buffer.alloc(32)}),/E_CACHE_LEDGER/);
 assert.notEqual(build({...opts,owner:'other'}).key,a.key);
 assert.throws(()=>build({...opts,metered:'yes'}),/invalid fragment options/);
}));

test('persistent generation relocates function definitions and calls across declaration reorder',()=>scratch(async root=>{
 const opts={...base,root},a=build(opts);
 const reordered=source.split('\n').reverse().join('\n'),b=build({...opts,source:reordered});
 assert.equal(b.key,a.key);assert.deepEqual([b.emitted,b.reused],[0,64]);
 assert.equal(b.code,compile(reordered));assert.equal((await load(b.code)).main(),42n);
 const added='fnc extra():int{return 17;}\n'+reordered,c=build({...opts,source:added});
 assert.deepEqual([c.emitted,c.reused],[1,64]);assert.equal(c.code,compile(added));assert.equal((await load(c.code)).main(),42n);
}));
