import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
const corpus=JSON.parse(await readFile(new URL('./fixtures/counted-generated-overflow-v1.json',import.meta.url),'utf8'));
test('generated checked projection arithmetic fails at runtime',async()=>{
 const dir=await mkdtemp(join(process.cwd(),'.counted-boundary-'));
 try{
  for(const c of corpus.cases){
   const input=join(dir,c.id+'.atto'),output=join(dir,c.id+'.mjs');
   await writeFile(input,c.source);
   const result=spawnSync(process.execPath,['bin/oreslang-jsc.mjs','--counted-ready-v1',input,'--out='+output],{encoding:'utf8'});
   assert.equal(result.status,0,c.id+': '+result.stderr);
   const {main}=await import(pathToFileURL(output));
   if(c.mode==='run'){
    assert.equal(await main(),BigInt(c.expected),c.id);
    assert.equal(await main(),BigInt(c.expected),c.id);
   }else{
    assert.equal(c.mode,'overflow');
    for(let i=0;i<2;i++)await assert.rejects(main(),e=>e instanceof RangeError&&e.message==='E_I64_OVERFLOW',c.id);
   }
   console.log('COUNTED_GENERATED_OVERFLOW_PASS '+c.id);
  }
 }finally{await rm(dir,{recursive:true,force:true});}
});
