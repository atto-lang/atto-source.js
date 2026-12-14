import test from 'node:test';
import assert from 'node:assert/strict';
import {PoolRetirementRegistryV1 as Registry} from '../src/pool-retirement-registry-v1.mjs';

const make=()=>new Registry({maxPools:2,maxStorageBytes:32,obligationLimit:5,ioByteLimit:32,physicalCapacity:2});
function* orders(items){
  if(items.length===0){yield [];return}
  for(let i=0;i<items.length;i++)for(const tail of orders(items.filter((_,j)=>j!==i)))yield [items[i],...tail];
}

test('all six-event orders compose pool debt with exact physical receipts',async()=>{
  let histories=0,leases=0,receipts=0;
  for(const order of orders([0,1,2,3,4,5]))for(let mask=0;mask<16;mask++){
    const r=make(),peer=make(),p=[r.register(3,8),r.register(1,8)],h=r.beginHandler();
    const old=r.enrollPhysical();assert.ok(old);assert.equal(r.settlePhysical(old),true);
    const tickets=[r.enrollPhysical(),r.enrollPhysical()],foreign=peer.enrollPhysical();
    assert.ok(tickets.every(Boolean));assert.ok(foreign);
    assert.equal(r.enrollPhysical(),null);
    assert.equal(r.settlePhysical(old),false);assert.equal(r.settlePhysical(foreign),false);
    const work=Array.from({length:4},(_,i)=>r.launch(p[i<3?0:1],h,b=>{b[0]=i+1}));
    await Promise.all(work.map(w=>w.ready));
    assert.equal(r.close(),true);r.finishHandler(h);peer.close();
    const cancelled=mask%2;
    assert.equal(r.cancelPhysical(tickets[cancelled]),true);
    assert.equal(r.cancelPhysical(tickets[cancelled]),false);
    assert.equal(r.enrollPhysical(),null);
    let live=4,driver=2,cancelDebt=1;const left=[3,1];
    for(const event of order){
      assert.equal(r.tryRetire(),false);const s=r.snapshot();
      assert.equal(s.retired,false);assert.equal(s.ledger.retired,false);
      assert.equal(s.ioBytes,8*live);assert.equal(s.ledger.handlers,0);
      assert.equal(s.physical.live+s.physical.cancelled,driver);
      assert.equal(s.physical.cancelled,cancelDebt);
      for(let j=0;j<2;j++){
        assert.equal(s.pools[j].leased,left[j]);
        assert.equal(s.pools[j].storageBytes,left[j]===0?0:j===0?24:8);
      }
      if(event<4){
        const fault=new Error('callback fault'),fail=Boolean(mask&(1<<event));
        const result=await work[event].settle(async(b,outcome)=>{
          assert.equal(outcome.kind,'ok');assert.equal(b[0],event+1);
          await Promise.resolve();
          assert.equal(r.tryRetire(),false);
          await assert.rejects(work[event].settle(()=>{}),/execution stage/);
          if(fail)throw fault;
        }).then(()=>null,e=>e);
        assert.equal(result,fail?fault:null);
        live--;left[event<3?0:1]--;leases++;
      }else{
        const i=event-4;
        // Trusted abstract receipt return, not a real worker exit.
        assert.equal(r.settlePhysical(tickets[i]),true);
        assert.equal(r.settlePhysical(tickets[i]),false);
        driver--;if(i===cancelled)cancelDebt--;receipts++;
      }
      assert.equal(r.tryRetire(),live===0&&driver===0);
      assert.equal(peer.tryRetire(),false);
    }
    assert.equal(r.snapshot().retired,true);
    assert.equal(peer.settlePhysical(foreign),true);assert.equal(peer.tryRetire(),true);
    histories++;
  }
  assert.deepEqual([histories,leases,receipts],[11520,46080,23040]);
  console.log('JS_RECEIPT_PRODUCT_PASS histories=11520 leases=46080 receipts=23040');
});
test('physical quarantine cannot be cleared by clean pooled callbacks',async()=>{
  for(let i=0;i<64;i++){
    const r=make(),p=r.register(2,8),h=r.beginHandler();
    const a=r.enrollPhysical(),b=r.enrollPhysical();
    const work=[r.launch(p,h,v=>{v[0]=7}),r.launch(p,h,v=>{v[0]=9})];
    await Promise.all(work.map(w=>w.ready));r.close();r.finishHandler(h);
    if(i&1)assert.equal(r.cancelPhysical(a),true);
    assert.equal(r.quarantinePhysical(a),true);
    assert.equal(r.settlePhysical(a),false);assert.equal(r.settlePhysical(b),false);
    for(const [j,w] of work.entries())await w.settle((v,o)=>{assert.equal(o.kind,'ok');assert.equal(v[0],j===0?7:9)});
    assert.equal(r.tryRetire(),false);const s=r.snapshot();
    assert.equal(s.ioBytes,0);assert.equal(s.pools[0].storageBytes,0);
    assert.equal(s.ledger.retired,false);assert.equal(s.physical.failed,true);
    assert.equal(s.physical.quarantine,1);assert.equal(s.physical.live,1);
  }
  console.log('JS_RECEIPT_QUARANTINE_PASS cases=64');
});
