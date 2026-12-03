import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {compile} from '../src/compiler.mjs';
import {compileCachedQualifiedScalarFragments as build,compileCachedScalarFragments as ordinary} from '../src/compiler-fragment-cache.node.mjs';
import {installationDigest} from '../src/compiler-cache-identity.node.mjs';
import {makeLedgerRecord} from '../src/compiler-cache-envelope.node.mjs';
import {describeQualifiedScalarSource as describe} from '../src/scalar-incremental-plan.mjs';
const source=['fnc f():int{return 40;}','fnc g():int{return f()+1;}','pub fnc main():int{return g()+1;}'].join('\n');
const scope='tenant/qualified',master=Buffer.alloc(32,9),ledgerRecord=makeLedgerRecord(scope,1n,master),ledgerPin=createHash('sha256').update(ledgerRecord).digest();
const base={source,owner:'workspace:shop',unit:'src/main.atto',scope,master,ledgerRecord,ledgerPin,expectedCompilerSha256:installationDigest('scalar')};
const ids=Object.fromEntries(describe(source,base.owner,base.unit).declarations.map(d=>[d.name,d.id]));
const load=code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
async function scratch(fn){const root=mkdtempSync(join(tmpdir(),'atto-qualified-'));try{return await fn(root)}finally{rmSync(root,{recursive:true,force:true});}}
test('qualified generation survives restart and explains precise edits',async()=>{
 if(process.env.ATTO_QUALIFIED_CHILD){
   const r=build({...base,root:process.env.ATTO_QUALIFIED_CHILD});
   assert.deepEqual([r.emitted,r.reused,r.changes.behaviorImpact.length],[0,3,0]);
   assert.equal((await load(r.code)).main(),42n);
   console.log('QUALIFIED_CHILD_REUSED');return;
 }
 await scratch(async root=>{
   const opts={...base,root},a=build(opts);
   assert.deepEqual([a.emitted,a.reused,a.retained],[3,0,true]);
   assert.deepEqual(a.changes.added,Object.values(ids).sort());
   const env={...process.env,ATTO_QUALIFIED_CHILD:root};delete env.NODE_TEST_CONTEXT;
   const child=spawnSync(process.execPath,['--test','--test-name-pattern=qualified generation survives',new URL(import.meta.url).pathname],{env,encoding:'utf8',timeout:60000});
   assert.equal(child.status,0,child.stdout+child.stderr);assert.match(child.stdout,/QUALIFIED_CHILD_REUSED/);
   const reordered=source.split('\n').reverse().join('\n'),b=build({...opts,source:reordered});
   assert.deepEqual([b.emitted,b.reused,b.changes.behaviorImpact.length],[0,3,0]);
   assert.equal(b.code,compile(reordered));
   const edited=reordered.replace('return 40','return 41'),c=build({...opts,source:edited});
   assert.deepEqual(c.changes.bodyChanged,[ids.f]);assert.deepEqual(c.changes.interfaceChanged,[]);
   assert.deepEqual(c.changes.behaviorImpact,Object.values(ids).sort());
   assert.deepEqual([c.emitted,c.reused],[1,2]);
   assert.equal(c.code,compile(edited));assert.equal((await load(c.code)).main(),43n);
   const path=join(root,'slot-'+c.key[0]),before=readFileSync(path);
   assert.throws(()=>build({...opts,source:edited.replace('f()+1','missing()+1')}));
   assert.deepEqual(readFileSync(path),before);
 });
});
test('qualified generations are separated by package, file, and profile',()=>scratch(root=>{
 const a=build({...base,root});
 for(const patch of [{owner:'pin:other'},{unit:'src/other.atto'},{metered:true}]){
   const b=build({...base,root,...patch});
   assert.notEqual(a.key,b.key);assert.equal(b.emitted,3);
 }
 assert.notEqual(ordinary({...base,root}).key,a.key);
 assert.throws(()=>build({...base,root,unit:'../main.atto'}));
}));
