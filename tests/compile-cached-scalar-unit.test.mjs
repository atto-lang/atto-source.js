import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {compile} from '../src/compiler.mjs';
import {boundNamespaceCompilerClosureSha256} from '../src/compile-cached-bound-namespace.node.mjs';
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

test('installation digests cover the complete current static local compiler import closure',()=>{
 const hash=b=>createHash('sha256').update(b).digest('hex');
 const read=name=>readFileSync(new URL('../src/'+name,import.meta.url));
 // Independent graph walk for this reviewed static module subset.
 // Keep an explicit inventory in production; this audit must be revisited
 // if dynamic imports, new import syntax or external dependencies are added.
 function closure(root){
   const seen=new Set(),pending=[root];
   while(pending.length){
     const name=pending.pop();if(seen.has(name))continue;seen.add(name);
     const code=read(name).toString('utf8');
     for(const match of code.matchAll(/^\s*(?:import|export)\s+.*?from\s+['"]\.\/([^'"]+)['"]/gm))pending.push(match[1]);
   }
   return [...seen].sort();
 }
 const scalar=closure('compile-cached-scalar-unit.node.mjs');
 for(const name of ['portable-unicode-identifier-v1.mjs','ir-data-snapshot.mjs','entry-metering-v1.mjs','void-lambda-v1.mjs','int-const-lambda-v1.mjs'])assert.ok(scalar.includes(name),name);
 assert.equal(scalar.length,15);
 const entries=scalar.map(name=>[name,hash(read(name))]);
 const expected=hash(JSON.stringify(['atto-js-scalar-install-v2',entries]));
 assert.equal(scalarCompilerClosureSha256(),expected);
 for(let i=0;i<entries.length;i++){
   const modified=entries.map(([n,h],j)=>[n,j===i?hash(Buffer.concat([read(n),Buffer.from('\n// changed\n')])):h]);
   assert.notEqual(hash(JSON.stringify(['atto-js-scalar-install-v2',modified])),expected);
 }
 const bound=closure('compile-cached-bound-namespace.node.mjs');
 assert.equal(bound.length,17);
 const extra=bound.filter(name=>!scalar.includes(name));
 assert.deepEqual(extra,['compile-cached-bound-namespace.node.mjs','pinned-scalar-namespace-esm.node.mjs']);
 const ordered=['pinned-scalar-namespace-esm.node.mjs','compile-cached-bound-namespace.node.mjs'];
 assert.equal(boundNamespaceCompilerClosureSha256(),hash(JSON.stringify(['atto-js-bound-namespace-install-v1',expected,ordered.map(name=>[name,hash(read(name))])])));
 // Old incomplete manifest is a negative control, not a valid installation pin.
 const old=entries.filter(([name])=>!['portable-unicode-identifier-v1.mjs','ir-data-snapshot.mjs','entry-metering-v1.mjs','void-lambda-v1.mjs','int-const-lambda-v1.mjs'].includes(name));
 const stale=hash(JSON.stringify(['atto-js-scalar-install-v1',old]));
 const partial=entries.filter(([name])=>!['void-lambda-v1.mjs','int-const-lambda-v1.mjs'].includes(name));
 const previousProposal=hash(JSON.stringify(['atto-js-scalar-install-v2',partial]));
 const root=mkdtempSync(join(tmpdir(),'atto-incomplete-install-'));
 try {
   const opts={...config,root};
   const good=compileCachedScalarUnit(opts);
   const disk=()=>new Map(readdirSync(root).sort().map(n=>[n,readFileSync(join(root,n))]));
   const before=disk();
   const pins=[stale,previousProposal,...entries.map((_,i)=>hash(JSON.stringify(['atto-js-scalar-install-v2',entries.filter((_,j)=>i!==j)])))];
   assert.equal(new Set(pins).size,17);
   for(const pin of pins)for(const cold of [false,true]){
     assert.notEqual(pin,expected);
     assert.throws(()=>compileCachedScalarUnit({...opts,cold,expectedCompilerSha256:pin}),/E_CACHE_COMPILER/);
     assert.deepEqual(disk(),before);
   }
   assert.equal(compileCachedScalarUnit(opts).key,good.key);
   assert.equal(compileCachedScalarUnit(opts).reused,1);
 }finally{rmSync(root,{recursive:true,force:true});}
});
