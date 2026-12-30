import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {compileBoundedSequenceV1} from '../src/bounded-sequence-v1.mjs';
import {sequenceStorage} from './sequence-heap32-storage.mjs';
const root=resolve(process.argv[2]),manifest=JSON.parse(readFileSync(join(root,'manifest.json'),'utf8'));
assert.equal(manifest.cases.length,12);
const dir=mkdtempSync(join(tmpdir(),'atto-js-heap32-'));
const inputs=[...Array.from({length:41},(_,i)=>BigInt(i-20)),-9223372036854775808n,-4294967296n,-2147483649n,-256n,255n,256n,2147483648n,4294967296n,9223372036854775807n];
function expected(id,i){
 if(id==='array-write-frame'&&i>=0n&&i<3n){const a=[11,22,33];a[Number(i)]=42;return {status:0,stdout:[a[0],42,a[2]].join('\n')+'\n'};}
 if(id==='tuple-dynamic-read'&&i>=0n&&i<2n)return {status:0,stdout:[11,42][Number(i)]+'\n'};
 return {status:10,stdout:''};
}
let closed=0,external=0,exhaustion=0,permission=0,exception=0,rollback=0,preflight=0;
try{
 for(const c of manifest.cases){
  assert.match(c.id,/^[a-z0-9-]+$/);assert.equal(c.path,c.id+'.atto');
  const bytes=readFileSync(join(root,c.path));
  assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),c.blob);
  const source=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  for(const storage of ['scalar','heap32']){
   assert.throws(()=>compileBoundedSequenceV1(source,{storage}),{code:'E_PERMISSION'});permission++;
   const esm=compileBoundedSequenceV1(source,{allowStdio:true,storage});
   assert.equal(esm,compileBoundedSequenceV1(source,{allowStdio:true,storage}));
   const path=join(dir,c.id+'-'+storage+'.mjs');writeFileSync(path,esm);
   const guest=await import(pathToFileURL(path).href);
   assert.deepEqual(Object.keys(guest).sort(),['main','sequence_run']);
   for(const mode of ['array-buffer','wasm-linear']){
    const a=sequenceStorage(9,mode,{occupied:1});
    let stdout='';const print=v=>{assert.equal(typeof v,'bigint');stdout+=String(v)+'\n';};
    const status=guest.main(print,a);a.verifyIdle();
    const want=c.expected.kind==='stdout'?{status:0,stdout:c.expected.value}:{status:10,stdout:c.expected.stdoutBeforeFailure};
    assert.deepEqual({status,stdout},want);closed++;
    if(c.expected.kind==='stdout')for(const i of inputs){
     stdout='';const status=guest.sequence_run(i,print,a);a.verifyIdle();assert.deepEqual({status,stdout},expected(c.id,i));external++;
    }
    if(storage==='heap32'){
     const full=sequenceStorage(1,mode,{occupied:1});stdout='';
     assert.equal(guest.main(print,full),12);assert.equal(stdout,'');full.verifyIdle();full.close();exhaustion++;
     if(c.id==='array-write-frame'){
      const partial=sequenceStorage(1,mode);stdout='';
      assert.equal(guest.main(print,partial),12);assert.equal(stdout,'');partial.verifyIdle();
      for(let j=0;j<4095;j++){assert.equal(guest.main(print,partial),12);partial.verifyIdle();preflight++;}
      assert.equal(stdout,'');
      // A previous partial acquire/drop strategy would retire the only slot.
      assert.equal(partial.acquire(2),true);partial.release();partial.close();rollback++;
     }
     if(c.expected.kind==='stdout'){
      const failure=Error('host output failure');
      assert.throws(()=>guest.main(()=>{throw failure;},a),e=>e===failure);a.verifyIdle();exception++;
      assert.throws(()=>guest.main(()=>guest.main(print,a),a),/active sequence/);a.verifyIdle();exception++;
      stdout='';assert.equal(guest.main(print,a),0);assert.equal(stdout,c.expected.value);a.verifyIdle();
     }
    }
    a.close();
   }
   console.log(JSON.stringify({id:c.id,storage,esm_sha256:createHash('sha256').update(esm).digest('hex')}));
  }
 }
 assert.deepEqual([closed,external,exhaustion,permission,exception,rollback,preflight],[48,400,24,24,8,2,8190]);
 console.log('JS_DIRECT_HEAP32_ESM_PASS closed=48 external=400 exhaustion=24 permission=24 exception=8 rollback=2 preflight=8190');
}finally{rmSync(dir,{recursive:true,force:true});}
