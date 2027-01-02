import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {compile} from '../src/compiler.mjs';
import {compileCachedScalarUnit,scalarCompilerClosureSha256} from '../src/compile-cached-scalar-unit.node.mjs';
import {makeLedgerRecord} from '../src/compiler-cache-envelope.node.mjs';
const source='pub fnc main(): int { return 42; }',scope='tenant/unit',master=Buffer.alloc(32,7);
const ledgerRecord=makeLedgerRecord(scope,1n,master),ledgerPin=createHash('sha256').update(ledgerRecord).digest();
const config={source,owner:'example@1',unit:'main.atto',scope,master,ledgerRecord,ledgerPin,expectedCompilerSha256:scalarCompilerClosureSha256()};
const execute=async code=>(await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))).main();
test('actual compiler cold/warm persistent source-unit API and process restart',async()=>{
 const child=process.env.ATTO_CACHED_UNIT_CHILD;
 if(child){const hit=compileCachedScalarUnit({...config,root:child});assert.equal(hit.emitted,0);assert.equal(hit.reused,1);assert.equal(await execute(hit.code),42n);console.log('CACHED_SCALAR_CHILD_HIT');return;}
 const root=mkdtempSync(join(tmpdir(),'atto-cached-unit-'));
 try{
  const opts={...config,root};
  assert.throws(()=>compileCachedScalarUnit({...opts,cold:true,ledgerPin:Buffer.alloc(32)}),/E_CACHE_LEDGER/);
  const a=compileCachedScalarUnit(opts);assert.equal(a.emitted,1);assert.equal(a.code,compile(source));assert.equal(await execute(a.code),42n);
  const b=compileCachedScalarUnit(opts);assert.equal(b.reused,1);assert.equal(a.code,b.code);
  const env={...process.env,ATTO_CACHED_UNIT_CHILD:root};delete env.NODE_TEST_CONTEXT;
  const p=spawnSync(process.execPath,['--test','--test-reporter=tap',new URL(import.meta.url).pathname],{env,encoding:'utf8',timeout:60000});
  assert.equal(p.status,0,p.stdout+p.stderr);assert.match(p.stdout,/CACHED_SCALAR_CHILD_HIT/);
  const edit=source.replace('42','43');const c=compileCachedScalarUnit({...opts,source:edit});assert.notEqual(c.key,a.key);assert.equal(c.emitted,1);assert.equal(c.code,compile(edit));assert.equal(await execute(c.code),43n);
  const file=join(root,'slot-'+c.key[0]),before=readFileSync(file);
  assert.throws(()=>compileCachedScalarUnit({...opts,source:'pub fnc main(): int { return missing(); }'}),/unresolved identifier/);
  assert.deepEqual(readFileSync(file),before);
  assert.throws(()=>compileCachedScalarUnit({...opts,expectedCompilerSha256:'0'.repeat(64)}),/E_CACHE_COMPILER/);
  assert.throws(()=>compileCachedScalarUnit({...opts,source:source+'\ud800'}),/E_CACHE_INPUT/);
 }finally{rmSync(root,{recursive:true,force:true});}
});

// Independent inventory walk for the currently reviewed single-line static imports.
// New syntax/dynamic dependencies require updating the audit and production inventory.
test('complete compiler closure and old fingerprint rejection',()=>{
 const hash=b=>createHash('sha256').update(b).digest('hex');
 const read=name=>readFileSync(new URL('../src/'+name,import.meta.url));
 const seen=new Set(),pending=['compile-cached-scalar-unit.node.mjs'];
 while(pending.length){const n=pending.pop();if(seen.has(n))continue;seen.add(n);
   for(const m of read(n).toString('utf8').matchAll(/^\s*(?:import|export)\s+.*?from\s+['"]\.\/([^'"]+)['"]/gm))pending.push(m[1]);}
 const entries=[...seen].sort().map(n=>[n,hash(read(n))]);
 assert.equal(entries.length,22);
 assert.ok(seen.has('opaque-newtype-emitter.mjs'));
 const expected=hash(JSON.stringify(['atto-js-scalar-install-v3',entries]));
 assert.equal(scalarCompilerClosureSha256(),expected);
 const incomplete=hash(JSON.stringify(['atto-js-scalar-install-v3',entries.filter(([n])=>n!=='opaque-newtype-emitter.mjs')]));
 assert.notEqual(incomplete,expected);
 for(let i=0;i<entries.length;i++){
   const changed=entries.map(([n,h],j)=>[n,i===j?hash(Buffer.concat([read(n),Buffer.from('\\n// mutation')])):h]);
   assert.notEqual(hash(JSON.stringify(['atto-js-scalar-install-v3',changed])),expected);
 }
 const omitted=new Set(["module-names.mjs","reactive-int-v1.mjs","architecture-declarations-v1.mjs","schema-body-v1.mjs","schema-header-resolution-v1.mjs","portable-unicode-identifier-v1.mjs","ir-data-snapshot.mjs","entry-metering-v1.mjs","pipe-template-v1.mjs","void-lambda-v1.mjs","int-const-lambda-v1.mjs"]);
 const old=hash(JSON.stringify(['atto-js-scalar-install-v1',entries.filter(([n])=>!omitted.has(n))]));
 assert.notEqual(old,expected);
 const root=mkdtempSync(join(tmpdir(),'atto-cache-input-'));
 try{
   assert.throws(()=>compileCachedScalarUnit({...config,root,expectedCompilerSha256:old}),/E_CACHE_COMPILER/);
   assert.throws(()=>compileCachedScalarUnit({...config,root,expectedCompilerSha256:incomplete}),/E_CACHE_COMPILER/);
   for(const cold of ['false',0,null,{}])assert.throws(()=>compileCachedScalarUnit({...config,root,cold}),/E_CACHE_INPUT/);
   assert.throws(()=>compileCachedScalarUnit({...config,root:''}),/E_CACHE_PATH/);
   const a=compileCachedScalarUnit({...config,root});assert.equal(a.emitted,1);
   assert.equal(compileCachedScalarUnit({...config,root}).reused,1);
 }finally{rmSync(root,{recursive:true,force:true});}
});
