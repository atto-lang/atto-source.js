import test from 'node:test';
import assert from 'node:assert/strict';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {PoolRetirementRegistryV1 as Registry} from '../src/pool-retirement-registry-v1.mjs';
const make=(physicalCapacity=2)=>new Registry({maxPools:2,maxStorageBytes:16,obligationLimit:4,ioByteLimit:16,physicalCapacity});
const workerCode=`
const {parentPort,workerData}=require('node:worker_threads');
const view=new Uint8Array(workerData.buffer);
parentPort.once('message',m=>{
  if(m!=='release')throw Error('bad release');
  // Actual final access after logical completion; no earlier refund allowed.
  view[1]=workerData.value+1;
  parentPort.close();
});
view[0]=workerData.value;
parentPort.postMessage(view[0]);
`;
test('real worker exit remains charged after logical callbacks drain', {timeout:120000}, async()=>{
  for(let round=0;round<32;round++){
    const r=make(),peer=make(1),h=r.beginHandler();
    const pools=[r.register(1,8),r.register(1,8)];
    const tickets=[r.enrollPhysical(),r.enrollPhysical()],foreign=peer.enrollPhysical();
    assert.ok(tickets.every(Boolean));assert.ok(foreign);
    assert.equal(r.enrollPhysical(),null);assert.equal(r.settlePhysical(foreign),false);
    assert.equal(peer.settlePhysical(tickets[0]),false);
    const workers=[],exits=[],messages=[],buffers=[];
    try{
      for(let i=0;i<2;i++){
        const buffer=new SharedArrayBuffer(2);buffers.push(new Uint8Array(buffer));
        const worker=new Worker(workerCode,{eval:true,workerData:{buffer,value:41+i}});
        workers.push(worker);exits.push(once(worker,'exit'));messages.push(once(worker,'message'));
        // Ensure early worker errors never become unhandled rejections.
        exits[i].catch(()=>{});messages[i].catch(()=>{});
      }
      const work=pools.map((pool,i)=>r.launch(pool,h,async b=>{const [v]=await messages[i];b[0]=v;}));
      r.finishHandler(h);r.close();peer.close();
      assert.equal(r.cancelPhysical(tickets[0]),true);
      assert.equal(r.cancelPhysical(tickets[0]),false);
      assert.equal(r.enrollPhysical(),null);
      for(let i=0;i<2;i++){
        await work[i].ready;
        await work[i].settle(b=>assert.equal(b[0],41+i));
      }
      assert.equal(r.tryRetire(),false);
      const s=r.snapshot();
      assert.equal(s.ioBytes,0);assert.equal(s.ledger.handlers,0);
      assert.deepEqual(s.pools.map(p=>p.storageBytes),[0,0]);
      assert.deepEqual(s.physical,{capacity:2,live:1,cancelled:1,quarantine:0,failed:false});
      assert.deepEqual(buffers.map(b=>b[1]),[0,0]);
      const first=round%2;
      for(const [step,i] of [first,1-first].entries()){
        workers[i].postMessage('release');
        assert.deepEqual(await exits[i],[0]);
        assert.equal(buffers[i][1],42+i);
        assert.equal(r.settlePhysical(tickets[i]),true);
        assert.equal(r.settlePhysical(tickets[i]),false);
        assert.equal(r.tryRetire(),step===1);
        assert.equal(peer.tryRetire(),false);
      }
      assert.equal(peer.settlePhysical(foreign),true);assert.equal(peer.tryRetire(),true);
    }finally{
      await Promise.all(workers.map(w=>w.terminate()));
    }
  }
  console.log('PHYSICAL_WORKER_TAIL_PASS cases=32 workers=64 exits=64');
});
test('bounded identity and sticky quarantine',()=>{
  assert.throws(()=>make(4097),RangeError);
  const r=make(),old=r.enrollPhysical();assert.equal(r.settlePhysical(old),true);
  const a=r.enrollPhysical(),b=r.enrollPhysical();
  assert.equal(r.settlePhysical(old),false);
  assert.equal(r.quarantinePhysical(a),true);
  assert.equal(r.settlePhysical(a),false);assert.equal(r.settlePhysical(b),false);
  assert.equal(r.enrollPhysical(),null);r.close();assert.equal(r.tryRetire(),false);
  assert.deepEqual(r.snapshot().physical,{capacity:2,live:1,cancelled:0,quarantine:1,failed:true});
  const legacy=make(0);assert.equal(legacy.enrollPhysical(),null);legacy.close();assert.equal(legacy.tryRetire(),true);
});
test('serialized admission and close in both microtask orders',async()=>{
  for(let i=0;i<256;i++){
    const r=make(1);let token;
    const enroll=()=>{token=r.enrollPhysical()};const close=()=>r.close();
    await Promise.all((i%2?[close,enroll]:[enroll,close]).map(fn=>Promise.resolve().then(fn)));
    assert.equal(r.tryRetire(),token===null);
    if(token)assert.equal(r.settlePhysical(token),true);
    assert.equal(r.tryRetire(),true);assert.equal(r.enrollPhysical(),null);
  }
  console.log('PHYSICAL_WORKER_SEAL_PASS cases=256');
});
