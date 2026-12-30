import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {compileCountedReadyV1} from '../src/counted-select-ready-compiler.mjs';

test('closed ready void select CLI completion preserves checked effects without Future or result',async()=>{
 const dir=await mkdtemp(join(process.cwd(),'.ready-void-'));
 try{
  for(const [i,body] of ['await select<void> { default: -> {} };','await select<void> over default: -> { 6 * 7; } end;'].entries()){
   const src='pub susp fnc main(): int { '+body+' return 42; }';
   const input=join(dir,'case'+i+'.atto'),output=join(dir,'guest'+i+'.mjs');
   await writeFile(input,src);
   const r=spawnSync(process.execPath,['bin/oreslang-jsc.mjs','--counted-ready-v1',input,'--out='+output],{encoding:'utf8'});
   assert.equal(r.status,0,r.stderr);
   assert.equal(await (await import(pathToFileURL(output))).main(),42n);
   const lowered=compileCountedReadyV1(src).split('export async function main()')[1];
   assert.doesNotMatch(lowered,/_ready\(|_awaitReady\(|_startBatch\(/);
  }
  const overflow=join(dir,'overflow.mjs');
  await writeFile(overflow,compileCountedReadyV1('pub susp fnc main(): int { await select<void> { default: -> { 9223372036854775807 + 1; } }; return 42; }'));
  await assert.rejects((await import(pathToFileURL(overflow))).main(),/E_I64_OVERFLOW/);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('closed ready void select rejects transfer, capture, nested effect and escaping result',()=>{
 for(const body of [
  'await select<void> { default: -> { return 7; } };',
  'await select<void> { default: -> { return; } };',
  'await select<void> { default: -> { await select<int> { default: -> 7 }; } };',
  'const int x = 7; await select<void> { default: -> { x; } };',
  'const int x = await select<void> { default: -> {} };',
  'await select<void> { default: -> {} default: -> {} };',
  'await select<void> over default: -> {} };',
  'select<void> { default: -> {} };',
  'do select { default: -> {} }',
 ]) assert.throws(()=>compileCountedReadyV1('pub susp fnc main(): int { '+body+' return 42; }'),/E_COUNTED_READY_PROFILE/,body);
});
