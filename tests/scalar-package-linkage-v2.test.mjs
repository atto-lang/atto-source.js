import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {buildPackage} from '../src/build-package.mjs';
import {readVerifiedPackage} from '../src/package-admission.mjs';
import {loadTrustedNodePackage} from '../src/load-trusted-package.node.mjs';
import {scalarInterface} from '../src/scalar-package-interface.mjs';
const SHA='a'.repeat(40);
const hash=b=>createHash('sha256').update(b).digest('hex');
async function scratch(fn){
  const dir=await mkdtemp(join(tmpdir(),'atto-linkage-'));
  try{await fn(dir);}finally{await rm(dir,{recursive:true,force:true});}
}
async function build(dir,name,code,schemaVersion=2){
  const sourceFile=join(dir,name+'.atto'),outputDir=join(dir,name);
  await writeFile(sourceFile,code);
  const m=await buildPackage({sourceFile,outputDir,declaredCompilerSha:SHA,schemaVersion});
  const expect={directory:outputDir,target:'edge-js',expectedManifestSha256:hash(await readFile(join(outputDir,'manifest.json'))),
    expectedModuleSha256:m.moduleSha256,expectedSourceSha256:m.sourceSha256,expectedCompilerSha:SHA};
  if(schemaVersion===2)expect.expectedInterfaceSha256=m.interfaceSha256;
  return {m,expect};
}
test('actual compiler produces distinct compatible ESM packages, both execute',()=>scratch(async dir=>{
  const a=await build(dir,'a','pub fnc main(): int { return 42; }');
  const b=await build(dir,'b','pub fnc main(): int { return 43; }');
  assert.equal(a.m.interfaceSha256,b.m.interfaceSha256);
  assert.notEqual(a.m.moduleSha256,b.m.moduleSha256);
  const old=await loadTrustedNodePackage(a.expect);
  const next=await loadTrustedNodePackage({...b.expect,expectedInterfaceSha256:a.m.interfaceSha256});
  assert.deepEqual(old.invoke('main',[]),{type:'int64',value:'42'});
  assert.deepEqual(next.invoke('main',[]),{type:'int64',value:'43'});
  assert.deepEqual(old.invoke('main',[]),{type:'int64',value:'42'});
}));
test('public arity and named parameter changes invalidate, declaration reorder does not',()=>scratch(async dir=>{
  const a=await build(dir,'a','pub fnc f(int x): int { return x; } pub fnc g(): int { return 42; }');
  const b=await build(dir,'b','pub fnc g(): int { return 42; } pub fnc f(int x): int { return x; }');
  const c=await build(dir,'c','pub fnc f(int y): int { return y; } pub fnc g(): int { return 42; }');
  const d=await build(dir,'d','pub fnc f(): int { return 42; } pub fnc g(): int { return 42; }');
  assert.equal(a.m.interfaceSha256,b.m.interfaceSha256);
  for(const changed of [c,d]){
    assert.notEqual(a.m.interfaceSha256,changed.m.interfaceSha256);
    await assert.rejects(loadTrustedNodePackage({...changed.expect,expectedInterfaceSha256:a.m.interfaceSha256}),/interface incompatible/);
  }
}));
test('v2 digest required, v1 cannot satisfy v2 expectation',()=>scratch(async dir=>{
  const a=await build(dir,'a','pub fnc main(): int { return 42; }');
  const b=await build(dir,'b','pub fnc main(): int { return 42; }',1);
  await assert.rejects(readVerifiedPackage({...a.expect,expectedInterfaceSha256:undefined}),/interface digest/);
  await assert.rejects(readVerifiedPackage({...b.expect,expectedInterfaceSha256:a.m.interfaceSha256}),/legacy package/);
  assert.deepEqual((await loadTrustedNodePackage(b.expect)).invoke('main',[]),{type:'int64',value:'42'});
}));
test('loader-sensitive then and init exports rejected before package publication',()=>scratch(async dir=>{
  for(const name of ['then','init']){
    const sourceFile=join(dir,name+'.atto'),outputDir=join(dir,name);
    await writeFile(sourceFile,'pub fnc '+name+'(): int { return 42; }');
    await assert.rejects(buildPackage({sourceFile,outputDir,declaredCompilerSha:SHA,schemaVersion:2}));
    await assert.rejects(lstat(outputDir),{code:'ENOENT'});
  }
}));
test('forged rehashed interface metadata cannot override trusted expectation',()=>scratch(async dir=>{
  const a=await build(dir,'a','pub fnc f(int x): int { return x; }');
  const path=join(a.expect.directory,'manifest.json');
  const m=JSON.parse(await readFile(path,'utf8'));
  m.publicInterface[0].params=['different'];
  await writeFile(path,JSON.stringify(m));
  await assert.rejects(readVerifiedPackage({...a.expect,expectedManifestSha256:hash(await readFile(path))}),/invalid scalar package interface/);
}));
test('verified signature arrays are immutable',()=>scratch(async dir=>{
  const a=await build(dir,'a','pub fnc f(int x): int { return x; }');
  const {manifest}=await readVerifiedPackage(a.expect);
  assert.ok(Object.isFrozen(manifest.publicInterface));
  assert.ok(Object.isFrozen(manifest.publicInterface[0]));
  assert.ok(Object.isFrozen(manifest.publicInterface[0].params));
}));

test('canonical ABI commits to parameter order and target but not declaration order',()=>{
 const sig=(name,params=[])=>({name,params,resultType:'int'});
 const a=sig('a',['x','y']),b=sig('b'),c=sig('c',['z']);
 const baseline=scalarInterface([a,b,c],'edge-js');
 for(const order of [[a,b,c],[a,c,b],[b,a,c],[b,c,a],[c,a,b],[c,b,a]])
   assert.equal(scalarInterface(order,'edge-js').sha256,baseline.sha256);
 for(const altered of [[sig('a',['y','x']),b,c],[sig('a',['x']),b,c],[sig('a',['x','q']),b,c],[sig('d',['x','y']),b,c],[a,b]])
   assert.notEqual(scalarInterface(altered,'edge-js').sha256,baseline.sha256);
 assert.notEqual(scalarInterface([a,b,c],'browser').sha256,baseline.sha256);
});
test('signature descriptor admission denies malformed arrays without reading getters',()=>{
 const sig=(name,params=[])=>({name,params,resultType:'int'});
 for(const bad of [[sig('then')],[sig('init')],[sig('a'),sig('a')],[sig('a',['x','x'])],[sig('a',['bad-name'])],
   [{...sig('a'),resultType:'bool'}],[{...sig('a'),extra:1}],Array(1),[sig('a',Array(1))],
   Object.assign([sig('a')],{extra:1}),[sig('a',Array.from({length:129},(_,i)=>'p'+i))]])
   assert.throws(()=>scalarInterface(bad,'edge-js'),/invalid scalar package interface/);
 let reads=0;
 const ordinary=sig('a',['x','y']);
 const proxy=new Proxy(ordinary,{get(){reads++;throw Error('getter ran');}});
 const expected=scalarInterface([ordinary],'edge-js');
 assert.equal(scalarInterface([proxy],'edge-js').sha256,expected.sha256);
 assert.equal(reads,0);
 assert.ok(Object.isFrozen(expected.entries[0].params));
});
test('a correctly pinned artifact with wrong declared arity fails namespace admission',()=>scratch(async dir=>{
 const a=await build(dir,'a','pub fnc f(int x):int{return x;}');
 const module='export function f(){return 42n;}';
 const mutated={...a.m,moduleSha256:hash(module)};
 const raw=JSON.stringify(mutated);
 await writeFile(join(a.expect.directory,'module.mjs'),module);
 await writeFile(join(a.expect.directory,'manifest.json'),raw);
 await assert.rejects(loadTrustedNodePackage({...a.expect,expectedManifestSha256:hash(raw),expectedModuleSha256:hash(module)}),/arity differs/);
}));

import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

test('same source bytes and declared compiler produce byte-identical packages across directories',()=>scratch(async dir=>{
  const code='pub fnc main(): int { return 42; }';
  for(const schemaVersion of [1,2]){
    const a=await build(dir,'repro-a-'+schemaVersion,code,schemaVersion);
    const b=await build(dir,'repro-b-'+schemaVersion,code,schemaVersion);
    for(const name of ['module.mjs','manifest.json']){
      assert.deepEqual(await readFile(join(a.expect.directory,name)),await readFile(join(b.expect.directory,name)),name);
    }
    assert.equal(a.m.sourceSha256,hash(code));
    assert.deepEqual(a.m,b.m);
  }
}));

test('source byte identity is distinct from scalar interface identity',()=>scratch(async dir=>{
  const code='pub fnc main(): int { return 42; }';
  const a=await build(dir,'lf',code+'\n');
  const b=await build(dir,'crlf',code+'\r\n');
  assert.equal(a.m.sourceSha256,hash(code+'\n'));
  assert.equal(b.m.sourceSha256,hash(code+'\r\n'));
  assert.notEqual(a.m.sourceSha256,b.m.sourceSha256);
  assert.equal(a.m.interfaceSha256,b.m.interfaceSha256);
}));

test('compiler-produced scalar ESM runs alone in a fresh Node process',()=>scratch(async dir=>{
  const a=await build(dir,'compile','pub fnc main(): int { return 42; }');
  const runtime=await mkdtemp(join(dir,'runtime-'));
  const modulePath=join(runtime,'module.mjs');
  await writeFile(modulePath,await readFile(join(a.expect.directory,'module.mjs')),{flag:'wx'});
  // No compiler, loader, source or manifest is copied into the runtime directory.
  const child=spawnSync(process.execPath,['--input-type=module','-e',
    'const m=await import(process.argv[1]); if(m.main()!==42n) process.exit(1);',
    pathToFileURL(modulePath).href],{cwd:runtime,encoding:'utf8',timeout:10000,env:{}});
  assert.ifError(child.error);
  assert.equal(child.signal,null);
  assert.equal(child.status,0,child.stderr);
}));
