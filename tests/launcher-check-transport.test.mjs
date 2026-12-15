import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const cli=fileURLToPath(new URL('../bin/oreslang-jsc.mjs',import.meta.url));
test('exact forwarded scalar check distinguishes source rejection from unavailable verdict',()=>{
 const dir=mkdtempSync(join(tmpdir(),'atto-js-transport-'));
 try{
  const run=args=>spawnSync(process.execPath,[cli,...args],{cwd:dir,encoding:'utf8',timeout:10000});
  const fixtures=[
   ['valid.atto','pub fnc main(): int { return 42; }',0],
   ['invalid.atto','pub fnc main(): int { return true; }',1],
   ['module.atto','define module Billing as pub fnc identity(int v): int { return v; } end',2],
   ['actor.atto','define actor Worker as end',2]
  ];
  for(const [name,source,wanted] of fixtures){
   writeFileSync(join(dir,name),source);
   const result=run(['--permission-check=runtime','--check',name]);
   assert.ifError(result.error);assert.equal(result.signal,null);assert.equal(result.status,wanted,result.stderr);
   if(wanted===0)assert.equal(result.stdout,'OK\n');
  }
  for(const args of [
   ['--check','missing.atto'],['--check','valid.atto','--out=out.mjs'],
   ['--allow-all','--check','valid.atto'],['valid.atto','--out=out.mjs'],
   ['--permission-check=runtime','--check','valid.atto']
  ])assert.equal(run(['--permission-check=runtime',...args]).status,2);
  assert.deepEqual(readdirSync(dir).sort(),fixtures.map(f=>f[0]).sort());
 }finally{rmSync(dir,{recursive:true,force:true});}
});
