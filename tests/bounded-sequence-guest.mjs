import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {compileBoundedSequenceV1} from '../src/bounded-sequence-v1.mjs';
const root=resolve(process.argv[2]),manifest=JSON.parse(readFileSync(join(root,'manifest.json'),'utf8'));
assert.equal(manifest.cases.length,12);
const dir=mkdtempSync(join(tmpdir(),'atto-js-sequence-'));
const inputs=[...Array.from({length:41},(_,i)=>BigInt(i-20)),-9223372036854775808n,-4294967296n,-2147483649n,-256n,255n,256n,2147483648n,4294967296n,9223372036854775807n];
let pos=0,neg=0,accepted=0,rejected=0,permission=0;
try{
 for(const c of manifest.cases){
  assert.match(c.id,/^[a-z0-9-]+$/);assert.equal(c.path,c.id+'.atto');
  const bytes=readFileSync(join(root,c.path));
  assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),c.blob);
  const source=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  assert.throws(()=>compileBoundedSequenceV1(source),{code:'E_PERMISSION'});permission++;
  const esm=compileBoundedSequenceV1(source,{allowStdio:true});
  assert.equal(esm,compileBoundedSequenceV1(source,{allowStdio:true}));
  const path=join(dir,c.id+'.mjs');writeFileSync(path,esm);
  const guest=await import(pathToFileURL(path).href);
  assert.deepEqual(Object.keys(guest).sort(),['main','sequence_run']);
  let stdout='';const print=v=>{assert.equal(typeof v,'bigint');stdout+=String(v)+'\n';};
  const status=guest.main(print);
  if(c.expected.kind==='stdout'){assert.equal(status,0);assert.equal(stdout,c.expected.value);pos++;}
  else{assert.equal(status,10);assert.equal(stdout,c.expected.stdoutBeforeFailure);neg++;}
  console.log(JSON.stringify({id:c.id,esm_sha256:createHash('sha256').update(esm).digest('hex'),status,stdout}));
  if(c.expected.kind==='stdout')for(const i of inputs){
   stdout='';const status=guest.sequence_run(i,print);let expected=null;
   if(c.id==='array-write-frame'&&i>=0n&&i<3n){const a=[11,22,33];a[Number(i)]=42;expected=[a[0],42,a[2]].join('\n')+'\n';}
   if(c.id==='tuple-dynamic-read'&&i>=0n&&i<2n)expected=[11,42][Number(i)]+'\n';
   if(expected===null){assert.equal(status,10);assert.equal(stdout,'');rejected++;}
   else{assert.equal(status,0);assert.equal(stdout,expected);accepted++;}
  }
 }
 assert.deepEqual([pos,neg,accepted,rejected,permission],[2,10,5,95,12]);
 console.log('JS_SEQUENCE_ESM_PASS closed=12 external=100 permission_denials=12');
}finally{rmSync(dir,{recursive:true,force:true});}
