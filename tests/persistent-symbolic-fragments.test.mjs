import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {compile,compileUntrusted} from '../src/compiler.mjs';
import {compileCachedRelocatableScalarFragments as build,compileCachedScalarFragments as numeric} from '../src/compiler-fragment-cache.node.mjs';
import {installationDigest} from '../src/compiler-cache-identity.node.mjs';
import {makeLedgerRecord} from '../src/compiler-cache-envelope.node.mjs';
const master=Buffer.alloc(32,7),scope='tenant/symbolic',ledgerRecord=makeLedgerRecord(scope,1n,master),ledgerPin=createHash('sha256').update(ledgerRecord).digest();
const decls=['fnc f():int{return 40;}','fnc g():int{return f()+1;}','pub fnc main():int{return g()+1;}','fnc unused():int{return 0;}'];
const source=decls.join(' '),reversed=[...decls].reverse().join(' ');
const base={source,owner:'workspace:shop',unit:'main.atto',master,scope,ledgerRecord,ledgerPin,expectedCompilerSha256:installationDigest('scalar')};
const load=code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
async function scratch(fn){const root=mkdtempSync(join(tmpdir(),'atto-symbolic-'));try{return await fn(root)}finally{rmSync(root,{recursive:true,force:true});}}
test('symbolic templates survive process restart and declaration relocation',async()=>{
 if(process.env.ATTO_SYMBOLIC_CHILD){
   const r=build({...base,root:process.env.ATTO_SYMBOLIC_CHILD,source:reversed});
   assert.deepEqual([r.emitted,r.reused,r.retained],[0,4,true]);
   assert.equal(r.code,compile(reversed));assert.equal((await load(r.code)).main(),42n);
   console.log('SYMBOLIC_CHILD_4_HITS');return;
 }
 await scratch(async root=>{
   const opts={...base,root},a=build(opts);
   assert.deepEqual([a.emitted,a.reused,a.retained],[4,0,true]);assert.equal(a.code,compile(source));
   const env={...process.env,ATTO_SYMBOLIC_CHILD:root};delete env.NODE_TEST_CONTEXT;
   const child=spawnSync(process.execPath,['--test','--test-name-pattern=symbolic templates survive',new URL(import.meta.url).pathname],{env,encoding:'utf8',timeout:60000});
   assert.equal(child.status,0,child.stdout+child.stderr);assert.match(child.stdout,/SYMBOLIC_CHILD_4_HITS/);
   const warm=build({...opts,source:reversed});assert.deepEqual([warm.emitted,warm.reused],[0,4]);
   const edited=reversed.replace('return 40','return 41'),b=build({...opts,source:edited});
   assert.deepEqual([b.emitted,b.reused],[1,3]);assert.equal(b.code,compile(edited));assert.equal((await load(b.code)).main(),43n);
   const file=join(root,'slot-'+b.key[0]),before=readFileSync(file);
   assert.throws(()=>build({...opts,source:edited.replace('f()+1','missing()+1')}));
   assert.deepEqual(readFileSync(file),before);
   assert.equal(build({...opts,source:edited,cold:true}).code,b.code);
 });
});
test('numeric, symbolic, metered and distinct workspace identities are separated',()=>scratch(root=>{
 const opts={...base,root},a=build(opts),b=numeric(opts),c=build({...opts,metered:true});
 assert.equal(new Set([a.key,b.key,c.key]).size,3);
 assert.equal(c.code,compileUntrusted(source));
 assert.deepEqual([c.emitted,c.reused],[4,0]);
 const d=build({...opts,owner:'workspace:other'}),e=build({...opts,unit:'other.atto'});
 assert.equal(new Set([a.key,b.key,c.key,d.key,e.key]).size,5);
 for(const r of [d,e]){assert.deepEqual([r.emitted,r.reused],[4,0]);assert.equal(r.code,compile(source));}
 // Different keys can share a bounded replacement slot. Eviction is a
 // cold miss, not a cross-key hit or a guarantee of unlimited retention.
 const evicted=[b,c,d,e].some(r=>r.key[0]===a.key[0]);
 const recovered=build(opts);
 assert.deepEqual([recovered.emitted,recovered.reused],evicted?[4,0]:[0,4]);
 assert.equal(recovered.code,compile(source));
 assert.equal(build(opts).reused,4);
}));
