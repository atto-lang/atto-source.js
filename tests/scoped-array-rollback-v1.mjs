import assert from 'node:assert/strict';
import {createScopedBackingBank} from '../src/multi-pool-scoped-backing-v1.mjs';
for(const mode of ['array-buffer','linear-memory']){
 const bank=createScopedBackingBank([248,8],2,mode), fixed=bank.backingBytes();
 const peer=bank.reserve([null,8]);assert(peer);
 for(let i=0;i<8;i++)bank.write(peer,1,i,91);
 let aborted=0,retries=0,denied=0;
 for(let stop=0;stop<=248;stop++){
  const lease=bank.reserve([248,null]);assert(lease);
  assert.deepEqual(bank.snapshot(),[248n,8n]);
  // Neither capacity nor receipt pressure may change the live leases.
  assert.equal(bank.reserve([1,null]),null);
  assert.equal(bank.reserve([0,null]),null);denied+=2;
  const fault=new Error('cancelled staged write');
  assert.throws(()=>{
   try{
    for(let i=0;i<stop;i++)bank.write(lease,0,i,255);
    throw fault;
   }finally{assert(bank.release(lease));}
  },err=>err===fault);
  aborted++;assert.deepEqual(bank.snapshot(),[0n,8n]);
  assert.equal(bank.release(lease),false);
  const retry=bank.reserve([248,null]);assert(retry);assert.notEqual(retry,lease);
  assert.equal(bank.release(lease),false);
  for(let i=0;i<248;i++)assert.equal(bank.read(retry,0,i),0);
  for(let i=0;i<8;i++)assert.equal(bank.read(peer,1,i),91);
  bank.write(retry,0,247,42);assert.equal(bank.read(retry,0,247),42);
  assert(bank.release(retry));retries++;
  assert.deepEqual(bank.snapshot(),[0n,8n]);assert.equal(bank.backingBytes(),fixed);
 }
 const last=bank.reserve([248,null]);assert(last);
 bank.write(last,0,0,7);bank.close();
 assert.equal(bank.reserve([0,null]),null);assert.equal(bank.isDrained(),false);
 assert.equal(bank.read(last,0,0),7);assert(bank.release(last));
 assert(bank.release(peer));assert(bank.isDrained());
 assert.deepEqual(bank.snapshot(),[0n,0n]);assert.equal(bank.backingBytes(),fixed);
 assert.deepEqual([aborted,retries,denied],[249,249,498]);
 console.log(`SCOPED_ARRAY_ROLLBACK_PASS mode=${mode} aborted=${aborted} retries=${retries} denied=${denied} fixed_bytes=${fixed}`);
}
