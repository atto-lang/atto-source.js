import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,readdirSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {compile} from '../src/compiler.mjs';
import {compileCachedRelocatableScalarFragments as build,scalarFragmentCompilerClosureSha256} from '../src/compile-cached-scalar-fragments.node.mjs';
import {makeLedgerRecord} from '../src/compiler-cache-envelope.node.mjs';
const scope='test/fragment',master=Buffer.alloc(32,7);
const ledgerRecord=makeLedgerRecord(scope,1n,master),ledgerPin=createHash('sha256').update(ledgerRecord).digest();
const cfg={scope,master,ledgerRecord,ledgerPin,owner:'test@1',unit:'main.atto',expectedCompilerSha256:scalarFragmentCompilerClosureSha256()};
const defs=['fnc a():int{return 10;}','fnc b():int{return 20;}','fnc add(int x,int y):int{return x+y;}','pub fnc main():int{return add(a(),add(b(),a()));}'];
const original=defs.join(' '),reordered=[...defs].reverse().join(' ');
const edited=reordered.replace('return 10;','return 11+1;');
const execute=async code=>(await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))).main();
function* perms(xs){if(!xs.length){yield [];return;}for(let i=0;i<xs.length;i++)for(const rest of perms(xs.filter((_,j)=>j!==i)))yield [xs[i],...rest];}
test('persistent relocation across real child restart, permutations, edits, rollback',async()=>{
 const child=process.env.ATTO_FRAGMENT_CHILD;
 if(child){
   const a=build({...cfg,root:child,source:reordered});
   assert.deepEqual([a.emitted,a.reused],[0,4]);assert.equal(a.code,compile(reordered));assert.equal(await execute(a.code),40n);
   console.log('PERSISTENT_FRAGMENT_CHILD|reused=4|guest=40');return;
 }
 const root=mkdtempSync(join(tmpdir(),'atto-fragment-'));
 try{
   const opts={...cfg,root},a=build({...opts,source:original,cold:true});
   assert.deepEqual([a.emitted,a.reused],[4,0]);assert.equal(a.retained,true);assert.equal(a.code,compile(original));assert.equal(await execute(a.code),40n);
   const path=join(root,'slot-'+a.key[0]),bytes=readFileSync(path),stamp=statSync(path).mtimeMs;
   const b=build({...opts,source:original});assert.deepEqual([b.emitted,b.reused],[0,4]);
   assert.deepEqual(readFileSync(path),bytes);assert.equal(statSync(path).mtimeMs,stamp);
   const env={...process.env,ATTO_FRAGMENT_CHILD:root};delete env.NODE_TEST_CONTEXT;
   const childResult=spawnSync(process.execPath,['--test','--test-reporter=tap','--test-name-pattern=persistent relocation',fileURLToPath(import.meta.url)],{env,encoding:'utf8',timeout:60000});
   assert.equal(childResult.status,0,childResult.stdout+childResult.stderr);assert.match(childResult.stdout,/PERSISTENT_FRAGMENT_CHILD\|reused=4\|guest=40/);
   for(const order of perms(defs)){
     const source=order.join(' '),c=build({...opts,source});
     assert.deepEqual([c.emitted,c.reused],[0,4]);assert.equal(c.code,compile(source));assert.equal(await execute(c.code),40n);
   }
   const d=build({...opts,source:edited});assert.deepEqual([d.emitted,d.reused],[1,3]);assert.equal(d.key,a.key);assert.equal(d.code,compile(edited));assert.equal(await execute(d.code),44n);
   const before=readFileSync(path);
   assert.throws(()=>build({...opts,source:edited.replace('add(a(),','missing(a(),')}));
   assert.deepEqual(readFileSync(path),before);
   assert.throws(()=>build({...opts,source:edited,expectedCompilerSha256:'0'.repeat(64)}),/E_CACHE_COMPILER/);
   assert.throws(()=>build({...opts,source:edited,ledgerPin:Buffer.alloc(32)}),/E_CACHE_LEDGER/);
   assert.throws(()=>build({...opts,source:edited,cold:'true'}),/E_CACHE_INPUT/);
   assert.deepEqual(readFileSync(path),before);
   const warm=build({...opts,source:edited});assert.deepEqual([warm.emitted,warm.reused],[0,4]);
   const cold=build({...opts,source:edited,cold:true});assert.equal(cold.code,warm.code);assert.deepEqual([cold.emitted,cold.reused],[4,0]);
   assert.deepEqual(readdirSync(root),['slot-'+a.key[0]]);
 }finally{rmSync(root,{recursive:true,force:true});}
});
