import test from 'node:test';
import assert from 'node:assert/strict';
import {PoolRetirementRegistryV1} from '../src/pool-retirement-registry-v1.mjs';
const make=()=>new PoolRetirementRegistryV1({maxPools:3,maxStorageBytes:24,obligationLimit:8,ioByteLimit:16});
const gate=()=>{let release;const promise=new Promise(r=>release=r);return {promise,release}};
test('all registered pools and handlers must drain; callback exceptions do not refund early',async()=>{
  let cases=0,denials=0,reads=0;
  for(const reverse of [false,true])for(const faults of [0,1,2,3])
    for(const cancel of [0,1])for(let repeat=0;repeat<4;repeat++){
      const r=make(), peer=make(), p=[r.register(1,8),r.register(1,8)];
      r.register(1,8); // unused but still registered storage
      const foreign=peer.register(1,8), h=r.beginHandler(), ph=peer.beginHandler();
      assert.throws(()=>r.launch(foreign,h,()=>{}),/foreign pool/);
      assert.throws(()=>r.launch(p[0],ph,()=>{}),/obligation/);
      assert.throws(()=>r.register(1,1),/registry full/);
      assert.equal(r.tryRetire(),false);denials+=4;
      const g=[gate(),gate()];
      const work=p.map((token,i)=>r.launch(token,h,async b=>{await g[i].promise;b[0]=17+i;reads++}));
      assert.equal(r.close(),true);assert.equal(r.close(),false);
      assert.throws(()=>r.register(1,1),/registry closed/);
      assert.throws(()=>r.beginHandler(),/registry closed/);
      assert.throws(()=>r.launch(p[0],h,()=>{}),/registry closed/);denials+=3;
      assert.equal(work[cancel].requestCancel(),true);
      assert.equal(work[cancel].requestCancel(),false);denials++;
      assert.equal(r.tryRetire(),false);denials++;
      assert.deepEqual(r.snapshot().pools.map(x=>x.storageBytes),[8,8,0]);
      for(const i of reverse?[1,0]:[0,1]){
        g[i].release();await work[i].ready;
        const entered=gate(),hold=gate(),err=new Error('injected');
        const settle=work[i].settle(async b=>{assert.equal(b[0],17+i);entered.release();await hold.promise;if(faults&(1<<i))throw err;}).then(()=>null,e=>e);
        await entered.promise;
        try{
          assert.equal(r.tryRetire(),false);denials++;
          assert.equal(r.snapshot().pools[i].leased,1);
          assert.equal(r.snapshot().pools[i].storageBytes,8);
          assert.ok(r.snapshot().ioBytes>=8);
          await assert.rejects(work[i].settle(()=>{}),/execution stage/);denials++;
        }finally{hold.release()}
        assert.equal(await settle,faults&(1<<i)?err:null);
      }
      assert.equal(r.tryRetire(),false);denials++;
      assert.equal(r.snapshot().ioBytes,0);
      assert.deepEqual(r.snapshot().pools.map(x=>x.storageBytes),[0,0,0]);
      assert.equal(r.snapshot().ledger.handlers,1);
      r.finishHandler(h);assert.equal(r.tryRetire(),true);assert.equal(r.tryRetire(),true);
      assert.equal(r.snapshot().retired,true);assert.equal(peer.snapshot().retired,false);
      peer.finishHandler(ph);peer.close();assert.equal(peer.tryRetire(),true);
      cases++;
    }
  assert.deepEqual([cases,reads,denials],[64,128,896]);
  console.log('PASS MULTIPOOL cases=64 completions=128 denials=896');
});
test('storage bounds and empty registry',()=>{
  const r=make();assert.throws(()=>r.register(2,13),/storage budget/);
  assert.equal(r.snapshot().registered,0);assert.equal(r.snapshot().reservedBytes,0);
  r.register(2,12);assert.throws(()=>r.register(1,1),/storage budget/);
  assert.equal(r.snapshot().reservedBytes,24);
  r.close();assert.equal(r.tryRetire(),true);
  const empty=make();empty.close();assert.equal(empty.tryRetire(),true);
});
test('detached storage remains quarantined, not clean retirement',async()=>{
  const r=make(),p=r.register(1,8),h=r.beginHandler();
  // Deliberate violation of trusted buffer ownership contract.
  const w=r.launch(p,h,b=>{structuredClone(b.buffer,{transfer:[b.buffer]})});
  await w.ready;await w.settle(()=>{});r.finishHandler(h);r.close();
  assert.equal(r.tryRetire(),false);assert.equal(r.tryRetire(),false);
  assert.equal(r.snapshot().pools[0].quarantined,1);
  assert.equal(r.snapshot().ledger.retired,false);
});
