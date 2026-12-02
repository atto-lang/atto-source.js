// Source-free artifact fixtures: exact-byte admission, actual Node ESM import,
// and ABI invocation are exercised independently of the compiler/builder.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {scalarInterface} from '../src/scalar-package-interface.mjs';
import {readVerifiedPackage} from '../src/package-admission.mjs';
import {loadTrustedNodePackage} from '../src/load-trusted-package.node.mjs';
import {HOST_ABI} from '../src/host-bridge.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const sig=(name,params=[])=>({name,params,resultType:'int'});
const wire=n=>({type:'int64',value:String(n)});
async function fixture(fn){
 const dir=await mkdtemp(join(tmpdir(),'atto-abi-fixture-'));
 try{
  async function publish(module,entries=[sig('main')],version=2){
   const abi=scalarInterface(entries,'edge-js');
   const manifest={schemaVersion:version,backend:'javascript',target:'edge-js',hostABI:HOST_ABI,module:'module.mjs',declaredCompilerSha:'a'.repeat(40),sourceSha256:hash('fixture source'),moduleSha256:hash(module),publicEntrypoints:entries.map(e=>e.name),declaredCapabilities:[],provenanceNote:'Source-free test fixture, not compiler provenance.'};
   if(version===2)Object.assign(manifest,{publicInterface:abi.entries,interfaceSha256:abi.sha256});
   const raw=JSON.stringify(manifest);
   await writeFile(join(dir,'manifest.json'),raw);await writeFile(join(dir,'module.mjs'),module);
   return {directory:dir,target:'edge-js',expectedManifestSha256:hash(raw),expectedModuleSha256:hash(module),expectedSourceSha256:manifest.sourceSha256,expectedCompilerSha:manifest.declaredCompilerSha,...(version===2?{expectedInterfaceSha256:abi.sha256}:{})};
  }
  await fn(publish,dir);
 }finally{await rm(dir,{recursive:true,force:true});}
}
test('real verified package invocation and immutable interface',()=>fixture(async publish=>{
 const options=await publish('export function add(a,b){return a+b;}',[sig('add',['a','b'])]);
 const loaded=await loadTrustedNodePackage(options);
 assert.deepEqual(loaded.invoke('add',[wire(40),wire(2)]),wire(42));
 assert.throws(()=>loaded.invoke('add',[wire(1)]),/arity mismatch/);
 assert.throws(()=>loaded.invoke('main',[]),/not permitted/);
 assert.ok(Object.isFrozen(loaded.manifest.publicInterface[0].params));
}));
test('digest pin, parameter order and v1 downgrade are fail-closed',()=>fixture(async publish=>{
 const a=await publish('export function f(x,y){return x-y;}',[sig('f',['x','y'])]);
 await assert.rejects(readVerifiedPackage({...a,expectedInterfaceSha256:undefined}),/interface digest/);
 const b=await publish('export function f(y,x){return x-y;}',[sig('f',['y','x'])]);
 assert.notEqual(a.expectedInterfaceSha256,b.expectedInterfaceSha256);
 await assert.rejects(readVerifiedPackage({...b,expectedInterfaceSha256:a.expectedInterfaceSha256}),/interface incompatible/);
 const v1=await publish('export function main(){return 42n;}',[sig('main')],1);
 await assert.rejects(readVerifiedPackage({...v1,expectedInterfaceSha256:a.expectedInterfaceSha256}),/legacy package/);
 assert.deepEqual((await loadTrustedNodePackage(v1)).invoke('main',[]),wire(42));
}));
test('exact pinned bytes with mismatched actual namespace are rejected',()=>fixture(async publish=>{
 for(const [module,pattern] of [
  ['export function main(x){return 42n;}',/arity differs/],
  ['export const main=42n;',/not a function/],
  ['export function other(){return 42n;}',/exports do not match/],
  ['export function main(){return 42n;} export function extra(){}',/exports do not match/]
 ])await assert.rejects(loadTrustedNodePackage(await publish(module)),pattern);
}));
test('callable then cannot substitute a namespace or invoke a callback',()=>fixture(async publish=>{
 const marker='__attoFixtureThenCalled';globalThis[marker]=0;
 try{
  for(const body of ['resolve({main:()=>99n});','throw Error("then invoked");','']){
   const options=await publish('export function main(){return 42n;} export function then(resolve){globalThis.__attoFixtureThenCalled++;'+body+'}');
   await assert.rejects(loadTrustedNodePackage(options),/exports do not match/);
   assert.equal(globalThis[marker],0);
  }
 }finally{delete globalThis[marker];}
}));
test('exact-digest loader rejects changed module and symlink',()=>fixture(async(publish,dir)=>{
 const a=await publish('export function main(){return 42n;}');
 await writeFile(join(dir,'module.mjs'),'export function main(){return 99n;}');
 await assert.rejects(loadTrustedNodePackage(a),/module digest mismatch/);
 const b=await publish('export function main(){return 42n;}');
 await writeFile(join(dir,'other.mjs'),'export function main(){return 42n;}');
 await rm(join(dir,'module.mjs'));await symlink('other.mjs',join(dir,'module.mjs'));
 await assert.rejects(readVerifiedPackage(b),/bounded regular non-symlink/);
}));
