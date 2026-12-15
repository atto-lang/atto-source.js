import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
const corpus=JSON.parse(await readFile(new URL('./fixtures/counted-decimal-separators-v1.json',import.meta.url),'utf8'));
test('decimal separator and signed literal boundary compile to actual ESM or fail closed',async()=>{
 const dir=await mkdtemp(join(process.cwd(),'.counted-boundary-'));
 try{
  for(const c of corpus.cases){
   const input=join(dir,c.id+'.atto'),output=join(dir,c.id+'.mjs');
   await writeFile(input,c.source);
   const result=spawnSync(process.execPath,['bin/oreslang-jsc.mjs','--counted-ready-v1',input,'--out='+output],{encoding:'utf8'});
   if(c.mode==='run'){
    assert.equal(result.status,0,c.id+': '+result.stderr);
    assert.equal(await (await import(pathToFileURL(output))).main(),BigInt(c.expected),c.id);
   }else{
    assert.notEqual(result.status,0,c.id);
    assert.match(result.stderr,new RegExp(c.diagnostic,'i'));
    await assert.rejects(readFile(output),{code:'ENOENT'});
   }
   console.log('COUNTED_DECIMAL_PASS '+c.id);
  }
 }finally{await rm(dir,{recursive:true,force:true});}
});
