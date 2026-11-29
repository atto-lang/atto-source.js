import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {compile,compileUntrusted} from '../src/compiler.mjs';
import {installationDigest} from '../src/compiler-cache-identity.node.mjs';
import {makeLedgerRecord} from '../src/compiler-cache-envelope.node.mjs';
import {compileCachedCheckedScalarIR as build} from '../src/compiler-checked-ir-cache.node.mjs';
const source='fnc helper(int x):int{return x+1;} pub fnc main():int{return helper(41);}';
const scope='tenant/checked-ir',master=Buffer.alloc(32,8),ledgerRecord=makeLedgerRecord(scope,1n,master),ledgerPin=createHash('sha256').update(ledgerRecord).digest();
const base={source,owner:'example@1',unit:'main.atto',scope,master,ledgerRecord,ledgerPin,expectedCompilerSha256:installationDigest('scalar')};
const execute=async code=>(await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))).main();
const snapshot=root=>readdirSync(root).sort().map(f=>[f,readFileSync(join(root,f)).toString('hex')]);
async function scratch(fn){const root=mkdtempSync(join(tmpdir(),'atto-checked-ir-'));try{return await fn(root)}finally{rmSync(root,{recursive:true,force:true});}}
test('exact checked scalar IR survives native process restart without frontend',async()=>{
 if(process.env.ATTO_CHECKED_IR_CHILD){
   const r=build({...base,root:process.env.ATTO_CHECKED_IR_CHILD});assert.deepEqual([r.frontendRuns,r.checkedIRHits],[0,1]);assert.equal(r.code,compile(source));assert.equal(await execute(r.code),42n);console.log('CHECKED_IR_CHILD_HIT');return;
 }
 await scratch(async root=>{
   const opts={...base,root},a=build(opts);
   assert.deepEqual([a.frontendRuns,a.checkedIRHits,a.retained],[1,0,true]);assert.equal(a.code,compile(source));assert.equal(await execute(a.code),42n);
   const b=build(opts);assert.deepEqual([b.frontendRuns,b.checkedIRHits],[0,1]);assert.equal(b.code,a.code);
   const env={...process.env,ATTO_CHECKED_IR_CHILD:root};delete env.NODE_TEST_CONTEXT;
   const p=spawnSync(process.execPath,['--test','--test-name-pattern=exact checked scalar IR',new URL(import.meta.url).pathname],{env,encoding:'utf8',timeout:60000});assert.equal(p.status,0,p.stdout+p.stderr);assert.match(p.stdout,/CHECKED_IR_CHILD_HIT/);
   const changed=source.replace('41','42'),c=build({...opts,source:changed});assert.notEqual(c.key,a.key);assert.deepEqual([c.frontendRuns,c.checkedIRHits],[1,0]);assert.equal(c.code,compile(changed));assert.equal(await execute(c.code),43n);
 });
});
test('checked IR admission fences and failed frontend preserve committed artifacts',()=>scratch(async root=>{
 const opts={...base,root},a=build(opts),before=snapshot(root);
 for(const bad of [{source:source.replace('helper(41)','missing(41)')},{source:'pub fnc main():int{return 1;}\ud800'},{cold:'yes'},{metered:1},{expectedCompilerSha256:'0'.repeat(64)},{ledgerPin:Buffer.alloc(32)}])assert.throws(()=>build({...opts,...bad}));
 assert.deepEqual(snapshot(root),before);
 const m=build({...opts,metered:true});assert.notEqual(m.key,a.key);assert.equal(m.frontendRuns,1);assert.equal(m.code,compileUntrusted(source));
 const w=build({...opts,metered:true});assert.equal(w.checkedIRHits,1);assert.equal(w.code,m.code);
 const forced=build({...opts,cold:true});assert.equal(forced.frontendRuns,1);assert.equal(forced.code,a.code);
 const path=join(root,'slot-'+a.key[0]);const bytes=readFileSync(path);bytes[bytes.length-1]^=1;writeFileSync(path,bytes);
 assert.throws(()=>build(opts));
 assert.equal(build({...opts,cold:true}).code,a.code);
}));
test('strict receipt complexity is a retention limit, not a valid source rejection',()=>scratch(async root=>{
 const body='-('.repeat(75)+'1'+')'.repeat(75);
 const src='pub fnc main():int{return '+body+';}';
 const cold=compile(src),r=build({...base,root,source:src});
 assert.equal(r.code,cold);assert.equal(r.retained,false);assert.equal(build({...base,root,source:src}).frontendRuns,1);
}));
