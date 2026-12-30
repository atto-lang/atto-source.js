// HOST_ONLY: deterministic constructor exceptions at real pool allocation sites.
// Global interception is limited to a synchronous register call in this isolated
// test process. This tests rollback of registry accounting, not GC or real OOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PoolRetirementRegistryV1} from '../src/pool-retirement-registry-v1.mjs';
const extent=123457,slots=3;
test('partial typed-array construction failure leaves peer and capacity intact',async()=>{
  let failures=0,allocations=0,retirementFences=0;
  for(let fail=0;fail<slots;fail++){
    const r=new PoolRetirementRegistryV1({maxPools:2,maxStorageBytes:slots*extent+8,obligationLimit:5,ioByteLimit:slots*extent+8,physicalCapacity:1});
    const peer=r.register(1,8),h=r.beginHandler(),ticket=r.enrollPhysical();
    assert.ok(ticket);assert.equal(r.cancelPhysical(ticket),true);
    const peerWork=r.launch(peer,h,b=>{b[0]=73});
    await peerWork.ready;
    const before=r.snapshot(),Native=globalThis.Uint8Array;
    let attempts=0,successes=0;
    const sentinel=new RangeError('injected allocation failure');
    const injected=new Proxy(Native,{construct(target,args){
      if(args.length===1&&args[0]===extent){
        if(attempts++===fail)throw sentinel;
        const result=Reflect.construct(target,args);
        assert.equal(result.byteLength,extent);successes++;return result;
      }
      return Reflect.construct(target,args);
    }});
    globalThis.Uint8Array=injected;
    try{assert.throws(()=>r.register(slots,extent),e=>e===sentinel)}
    finally{globalThis.Uint8Array=Native}
    assert.equal(attempts,fail+1);assert.equal(successes,fail);
    assert.deepEqual(r.snapshot(),before);
    failures++;allocations+=successes;
    const pool=r.register(slots,extent);
    assert.equal(r.snapshot().reservedBytes,slots*extent+8);
    assert.equal(r.snapshot().registered,2);
    const w=r.launch(pool,h,b=>{assert.equal(b.byteLength,extent);assert.ok(b.every(x=>x===0));b[0]=19});
    await w.ready;
    assert.equal(r.close(),true);r.finishHandler(h);
    assert.equal(r.tryRetire(),false);
    assert.equal(r.snapshot().pools[1].storageBytes,slots*extent);
    await peerWork.settle((b,o)=>{assert.equal(o.kind,'ok');assert.equal(b[0],73)});
    await w.settle((b,o)=>{
      assert.equal(o.kind,'ok');assert.equal(b[0],19);
      assert.equal(r.tryRetire(),false);
      assert.equal(r.snapshot().pools[1].storageBytes,slots*extent);
    });
    assert.equal(r.tryRetire(),false);
    assert.equal(r.snapshot().pools[1].storageBytes,0);
    assert.equal(r.snapshot().physical.cancelled,1);
    retirementFences++;
    assert.equal(r.settlePhysical(ticket),true);
    assert.equal(r.tryRetire(),true);assert.equal(r.tryRetire(),true);
  }
  assert.deepEqual([failures,allocations,retirementFences],[3,3,3]);
  console.log('JS_POOL_CONSTRUCTOR_ROLLBACK_PASS failpoints=3 successful_partial_allocations=3 physical_fences=3');
});
