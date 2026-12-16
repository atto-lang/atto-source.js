import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,openSync,closeSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const modules=["../src/posix-metadata-sink.node.mjs"];
for(const path of modules){
 const {writeAllMetadataBytes,createPosixMetadataSink}=await import(path);
 test(path+' short write progress sends each suffix exactly once',async()=>{
  const bytes=Buffer.from('é😀\n'),seen=[];
  let calls=0;
  await writeAllMetadataBytes(bytes,async(b,o,n)=>{const k=Math.min(n,++calls%3+1);seen.push(...b.subarray(o,o+k));return k;});
  assert.deepEqual(Buffer.from(seen),bytes);
  for(const n of [0,-1,99,NaN,0.5])await assert.rejects(()=>writeAllMetadataBytes(bytes,async()=>n),/invalid metadata write progress/);
  let accepted=0;await assert.rejects(()=>writeAllMetadataBytes(bytes,async(b,o,n)=>{if(o)throw Error('sink');accepted++;return 1;}),/sink/);assert.equal(accepted,1);
  for(const fd of [0,1,2,-1,NaN,3.5,2147483648])assert.throws(()=>createPosixMetadataSink(fd));
 });
 test(path+' POSIX inherited fd is explicit, isolated, and not closed by sink',{skip:process.platform==='win32'},()=>{
  const url=new URL(path,import.meta.url).href;
  const code='import {createPosixMetadataSink as make} from '+JSON.stringify(url)+';import {writeSync} from "node:fs";'+
   'const sink=make(3);await sink.write("é😀\\n");await sink.flush();writeSync(3,"tail\\n");process.stdout.write("out\\n");process.stderr.write("err\\n");';
  const r=spawnSync(process.execPath,['--input-type=module','-e',code],{stdio:['ignore','pipe','pipe','pipe'],timeout:10000,maxBuffer:65536});
  assert.ifError(r.error);assert.equal(r.signal,null);assert.equal(r.status,0,r.stderr?.toString());
  assert.deepEqual(r.stdout,Buffer.from('out\n'));assert.deepEqual(r.stderr,Buffer.from('err\n'));assert.deepEqual(r.output[3],Buffer.from('é😀\ntail\n'));
 });
 test(path+' detectable stdout descriptor alias is rejected before writing',{skip:process.platform==='win32'},()=>{
  const dir=mkdtempSync(join(tmpdir(),'atto-meta-alias-')),file=join(dir,'shared');const fd=openSync(file,'w+');
  try{
   const url=new URL(path,import.meta.url).href;
   const code='import {createPosixMetadataSink as make} from '+JSON.stringify(url)+';try{make(3);process.exitCode=1;}catch(e){if(!/aliases standard stream/.test(e.message))throw e;}';
   const r=spawnSync(process.execPath,['--input-type=module','-e',code],{stdio:['ignore',fd,'pipe',fd],timeout:10000});
   assert.ifError(r.error);assert.equal(r.signal,null);assert.equal(r.status,0,r.stderr?.toString());assert.equal(readFileSync(file).length,0);
  }finally{closeSync(fd);rmSync(dir,{recursive:true,force:true});}
 });
}
