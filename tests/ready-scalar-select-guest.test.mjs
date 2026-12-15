import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {compileCountedReadyV1} from '../src/counted-select-ready-compiler.mjs';

const cases=[
 'pub susp fnc main(): int { const Future<int> f = select<int> { default: -> 7 }; return (await f) + 35; }',
 'pub susp fnc main(): int { const int v = await select<int> { default: -> 7 }; return v + 35; }',
 'pub susp fnc main(): int { await select<int> { default: -> 7 }; return 42; }',
 'pub susp fnc main(): int { const Future<int> f = select<int> over default: -> 7 end; return (await f) + 35; }',
];
test('explicit ready profile executes canonical scalar stored, awaited and discarded forms using real CLI',async()=>{
 const dir=await mkdtemp(join(process.cwd(),'.ready-scalar-'));
 try{
  for(let i=0;i<cases.length;i++){
   const input=join(dir,'case'+i+'.atto'),output=join(dir,'guest'+i+'.mjs');
   await writeFile(input,cases[i]);
   const r=spawnSync(process.execPath,['bin/oreslang-jsc.mjs','--counted-ready-v1',input,'--out='+output],{encoding:'utf8'});
   assert.equal(r.status,0,r.stderr);
   assert.equal(await (await import(pathToFileURL(output))).main(),42n);
  }
  const overflow=join(dir,'overflow.mjs');
  await writeFile(overflow,compileCountedReadyV1('pub susp fnc main(): int { await select<int> { default: -> 9223372036854775807 + 1 }; return 42; }'));
  await assert.rejects((await import(pathToFileURL(overflow))).main(),/E_I64_OVERFLOW/);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('scalar-only ready profile rejects retired, lost, non-scalar and escaping selections',()=>{
 for(const source of [
 'pub susp fnc main(): int { const int v = select<int> { default: -> 7 }; return v + 35; }',
 'pub susp fnc main(): int { const Future<int> f = nb select<int> { default: -> 7 }; return (await f) + 35; }',
 'pub susp fnc main(): int { select<int> { default: -> 7 }; return 42; }',
 'pub susp fnc main(): int { await select<int> { default: -> true }; return 42; }',
 'pub susp fnc main(): int { const Future<int> f = select<int> { default: -> 7 }; return 42; }',
 'pub susp fnc main(): int { const Future<int> f = select<int> { default: -> 7 }; if 1 == 1 then return 42; fi return (await f) + 35; }',
 'pub susp fnc main(): int { const Future<int> f = select<int> { default: -> 7 }; const int n = await f; return (await f) + 35; }',
 'pub susp fnc main(): int { return 42; }',
 'pub susp fnc main(): int { do select { default: -> { return; } } return 42; }'
 ])assert.throws(()=>compileCountedReadyV1(source),/E_COUNTED_READY_PROFILE/,source);
});
test('direct default selection does not allocate a ready Future in generated main',()=>{
 const direct=compileCountedReadyV1(cases[2]).split('export async function main()')[1];
 const stored=compileCountedReadyV1(cases[0]).split('export async function main()')[1];
 assert.ok(direct);assert.ok(stored);
 assert.doesNotMatch(direct,/_ready\(|_awaitReady\(/);
 assert.match(stored,/_ready\(/);assert.match(stored,/_awaitReady\(/);
});

test('canonical semantic negatives report specific reasons and emit no artifact via CLI',async()=>{
 const dir=await mkdtemp(join(process.cwd(),'.ready-semantic-'));
 try{
  const bad=[
   ['pub susp fnc main(): int { const int v = select<int> { default: -> 7 }; return v + 35; }',/Future-to-value/],
   ['pub susp fnc main(): int { select<int> { default: -> 7 }; return 42; }',/unused-select-future/],
   ['pub susp fnc main(): int { await select<int> { default: -> true }; return 42; }',/incompatible-arm-result/],
   ['pub susp fnc main(): int { await select<int> { default: -> (false) }; return 42; }',/incompatible-arm-result/],
   ['pub susp fnc main(): int { const Future<int> f = nb select<int> { default: -> 7 }; return (await f) + 35; }',/retired nb select/]
  ];
  for(let i=0;i<bad.length;i++){
   const input=join(dir,'case'+i+'.atto'),output=join(dir,'guest'+i+'.mjs');
   await writeFile(input,bad[i][0]);
   const r=spawnSync(process.execPath,['bin/oreslang-jsc.mjs','--counted-ready-v1',input,'--out='+output],{encoding:'utf8'});
   assert.notEqual(r.status,0);assert.match(r.stderr,bad[i][1]);
   await assert.rejects(import(pathToFileURL(output)),{code:'ERR_MODULE_NOT_FOUND'});
  }
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('typed boolean literals are valid pure conditions, but invalid scalar select results',async()=>{
 const dir=await mkdtemp(join(process.cwd(),'.ready-bool-'));
 try{
  const out=join(dir,'guest.mjs');
  await writeFile(out,compileCountedReadyV1('pub susp fnc main(): int { if true and (1 == 1) then return 42; fi return await select<int> { default: -> 7 }; }'));
  assert.equal(await (await import(pathToFileURL(out))).main(),42n);
  for(const body of ['await select<int> { default: -> true }; return 42;', 'const Future<int> f = select<int> { default: -> false }; return await f;', 'await select<int> { default: -> (1 == 1) }; return 42;'])
   assert.throws(()=>compileCountedReadyV1('pub susp fnc main(): int { '+body+' }'),/incompatible-arm-result: expected int expression/);
 }finally{await rm(dir,{recursive:true,force:true});}
});
