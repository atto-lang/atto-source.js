import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile,symlink,unlink,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {buildPackage} from '../src/build-package.mjs';
import {readVerifiedPackage} from '../src/package-admission.mjs';
import {loadTrustedNodePackage} from '../src/load-trusted-package.node.mjs';
import {invokeTrustedModule} from '../src/host-bridge.mjs';

// These are LOCAL FIXTURE hashes only, NOT independently trusted release approvals.
const SHA='a'.repeat(40);
const hash=x=>createHash('sha256').update(x).digest('hex');
async function fixture(fn){
  const dir=await mkdtemp(join(tmpdir(),'ores-pkg-audit-'));
  try{
    const source=join(dir,'app.ores'),dest=join(dir,'package');
    await writeFile(source,'pub fnc main(): int {return 20 + 22;}');
    const manifest=await buildPackage({sourceFile:source,outputDir:dest,declaredCompilerSha:SHA});
    const expect={
      directory:dest,target:'edge-js',
      expectedManifestSha256:hash(await readFile(join(dest,'manifest.json'))),
      expectedModuleSha256:manifest.moduleSha256,
      expectedSourceSha256:manifest.sourceSha256,
      expectedCompilerSha:SHA
    };
    await fn({dir,source,dest,manifest,expect});
  }finally{await rm(dir,{force:true,recursive:true});}
}
test('approved-test fixture bytes roundtrip and execute trusted scalar ESM',async()=>{
 await fixture(async({dest,manifest,expect})=>{
   const pkg=await readVerifiedPackage(expect);
   assert.deepEqual(pkg.manifest.publicEntrypoints,['main']);
   assert.equal(hash(Buffer.from(pkg.moduleBase64,'base64')),manifest.moduleSha256);
   const ns=await import(pathToFileURL(join(dest,'module.mjs')));
   assert.deepEqual(invokeTrustedModule(ns,{entry:'main',allowlist:pkg.manifest.publicEntrypoints,args:[]}),{type:'int64',value:'42'});
 });
});
test('wrong source, manifest or module trusted hashes are rejected',async()=>{
 await fixture(async({expect})=>{
   await assert.rejects(readVerifiedPackage({...expect,expectedSourceSha256:'0'.repeat(64)}),/trusted expectations/);
   await assert.rejects(readVerifiedPackage({...expect,expectedManifestSha256:'0'.repeat(64)}),/manifest digest mismatch/);
   await assert.rejects(readVerifiedPackage({...expect,expectedModuleSha256:'0'.repeat(64)}),/trusted expectations/);
 });
});
test('incorrect target is rejected even if package bytes match',async()=>{
 await fixture(async({expect})=>{
   await assert.rejects(readVerifiedPackage({...expect,target:'browser'}),/trusted expectations/);
 });
});
test('mutated module content is rejected against trusted expected hash',async()=>{
 await fixture(async({dest,expect})=>{
   await writeFile(join(dest,'module.mjs'),'export const main=()=>33n;');
   await assert.rejects(readVerifiedPackage(expect),/module digest mismatch/);
 });
});
test('symlink substituted for unchanged module bytes is rejected',async()=>{
 await fixture(async({dest,expect})=>{
   const moduleFile=join(dest,'module.mjs'),alternate=join(dest,'real.mjs');
   await writeFile(alternate,await readFile(moduleFile));
   await unlink(moduleFile);await symlink(alternate,moduleFile);
   await assert.rejects(readVerifiedPackage(expect),/package file inaccessible|non-symlink|bounded regular/);
 });
});
test('trusted manifest bytes must still be valid UTF-8',async()=>{
 await fixture(async({dest,expect})=>{
   const path=join(dest,'manifest.json');
   const raw=await readFile(path);
   const needle=Buffer.from('caller-declared');
   const at=raw.indexOf(needle);
   assert.ok(at>=0);
   const invalid=Buffer.from(raw);
   invalid[at]=0xff;
   await writeFile(path,invalid);
   await assert.rejects(readVerifiedPackage({
     ...expect,expectedManifestSha256:hash(invalid)
   }),/invalid package JSON or UTF-8/);
 });
});
test('independently pinned manifest rejects duplicate JSON members and escaped aliases',async()=>{
 await fixture(async({dest,expect})=>{
   const manifestFile=join(dest,'manifest.json');
   const original=await readFile(manifestFile,'utf8');
   const expected=JSON.parse(original);
   for(const duplicate of [
     '"target":"browser",',
     String.raw`"t\u0061rget":"browser",`,
     '"moduleSha256":"'+ '0'.repeat(64) +'",',
     '"publicEntrypoints":[],'
   ]){
     // JSON.parse alone accepts these bytes with last-wins semantics and
     // materializes the original valid manifest despite conflicting claims.
     const ambiguous=original.replace(/^\s*\{/,match=>match+duplicate);
     assert.deepEqual(JSON.parse(ambiguous),expected);
     await writeFile(manifestFile,ambiguous);
     await assert.rejects(
       readVerifiedPackage({...expect,expectedManifestSha256:hash(ambiguous)}),
       /invalid package JSON or UTF-8/,
       'duplicate package member must be rejected before module admission'
     );
   }
 });
});

test('two package builders cannot both publish the same directory',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'ores-pkg-race-'));
 try{
   const source=join(dir,'source.ores'),dest=join(dir,'built');
   await writeFile(source,'pub fnc main(): int {return 42;}');
   const tasks=[0,1].map(()=>buildPackage({sourceFile:source,outputDir:dest,declaredCompilerSha:SHA}));
   const results=await Promise.allSettled(tasks);
   assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
   assert.equal(results.filter(x=>x.status==='rejected').length,1);
   assert.deepEqual(await readdir(dest),['manifest.json','module.mjs']);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('package builder rejects implicit import and lifecycle names before publication',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'atto-pkg-entrypoint-'));
 try{
   const source=join(dir,'source.ores');
   for(const name of ['then','init']){
     const dest=join(dir,name);
     await writeFile(source,'pub fnc '+name+'():int{return 42;}');
     await assert.rejects(buildPackage({sourceFile:source,outputDir:dest,declaredCompilerSha:SHA}),/unsupported public package entrypoint/);
     await assert.rejects(readdir(dest),{code:'ENOENT'});
   }
   // These remain ordinary lexical names when not published.
   await writeFile(source,'fnc then():int{return 42;} pub fnc main():int{return then();}');
   const manifest=await buildPackage({sourceFile:source,outputDir:join(dir,'good'),declaredCompilerSha:SHA});
   assert.deepEqual(manifest.publicEntrypoints,['main']);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('exact reviewed hashes do not authorize a declared then or init package export',async()=>{
 await fixture(async({dest,manifest,expect})=>{
   for(const name of ['then','init']){
     const module='export function '+name+'(){return 42n;}';
     const mutated={...manifest,publicEntrypoints:[name],moduleSha256:hash(module)};
     const raw=JSON.stringify(mutated);
     await writeFile(join(dest,'module.mjs'),module);
     await writeFile(join(dest,'manifest.json'),raw);
     await assert.rejects(readVerifiedPackage({...expect,expectedManifestSha256:hash(raw),expectedModuleSha256:hash(module)}),/invalid or unsupported package manifest/);
   }
 });
});

test('trusted loader inspects actual namespace without implicit then invocation',async()=>{
 await fixture(async({dest,manifest,expect})=>{
   const marker='__attoPackageThenAudit';
   globalThis[marker]=0;
   try{
     for(const module of [
       'export function main(){return 42n;} export function then(resolve){globalThis.__attoPackageThenAudit++;resolve({main:()=>99n});}',
       'export function main(){return 42n;} export function then(){globalThis.__attoPackageThenAudit++;throw Error("then invoked");}',
       'export function main(){return 42n;} export const then=0;'
     ]){
       const mutated={...manifest,moduleSha256:hash(module)};
       const raw=JSON.stringify(mutated);
       await writeFile(join(dest,'module.mjs'),module);
       await writeFile(join(dest,'manifest.json'),raw);
       await assert.rejects(loadTrustedNodePackage({...expect,expectedManifestSha256:hash(raw),expectedModuleSha256:hash(module)}),/module exports do not match reviewed manifest/);
       assert.equal(globalThis[marker],0);
     }
   }finally{delete globalThis[marker];}
 });
});
test('namespace wrapper preserves ordinary trusted compiler package execution',async()=>{
 await fixture(async({expect})=>{
   const loaded=await loadTrustedNodePackage(expect);
   assert.deepEqual(loaded.invoke('main',[]),{type:'int64',value:'42'});
 });
});

test('independently pinned module bytes must be valid UTF-8 before evaluation',async()=>{
 await fixture(async({dest,manifest,expect})=>{
  const prefix=Buffer.from('export function main(){return 42n;} // ');
  for(const tail of [[0x80],[0xff],[0xc0,0xaf],[0xc2],[0xe0,0x80,0xaf],[0xed,0xa0,0x80],
    [0xf0,0x80,0x80,0xaf],[0xf4,0x90,0x80,0x80],[0xf5,0x80,0x80,0x80],[0xe2,0x82]]){
   const module=Buffer.concat([prefix,Buffer.from(tail)]);
   const raw=JSON.stringify({...manifest,moduleSha256:hash(module)});
   await writeFile(join(dest,'module.mjs'),module);
   await writeFile(join(dest,'manifest.json'),raw);
   const pins={...expect,expectedManifestSha256:hash(raw),expectedModuleSha256:hash(module)};
   await assert.rejects(readVerifiedPackage(pins),/invalid package module UTF-8/);
   await assert.rejects(loadTrustedNodePackage(pins),/invalid package module UTF-8/);
  }
  for(const suffix of ['','ASCII','é','漢字','😀','\uFFFD','\u{10FFFF}']){
   const module=Buffer.concat([prefix,Buffer.from(suffix)]);
   const raw=JSON.stringify({...manifest,moduleSha256:hash(module)});
   await writeFile(join(dest,'module.mjs'),module);
   await writeFile(join(dest,'manifest.json'),raw);
   const pins={...expect,expectedManifestSha256:hash(raw),expectedModuleSha256:hash(module)};
   const admitted=await readVerifiedPackage(pins);
   assert.deepEqual(Buffer.from(admitted.moduleBase64,'base64'),module);
   assert.deepEqual((await loadTrustedNodePackage(pins)).invoke('main',[]),{type:'int64',value:'42'});
  }
 });
});
