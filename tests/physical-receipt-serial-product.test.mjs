import test from 'node:test';
import assert from 'node:assert/strict';
import {PoolRetirementRegistryV1 as R} from '../src/pool-retirement-registry-v1.mjs';
const orders=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
test('physical receipt competing terminal operations and stale identity',async()=>{
 let histories=0;
 for(const order of orders)for(let round=0;round<64;round++){
  const r=new R({maxPools:1,maxStorageBytes:8,obligationLimit:2,ioByteLimit:8,physicalCapacity:2});
  const old=r.enrollPhysical();assert.equal(r.settlePhysical(old),true);
  const t=r.enrollPhysical(),peer=r.enrollPhysical();assert.ok(t&&peer);r.close();
  const ops=[()=>r.cancelPhysical(t),()=>r.settlePhysical(t),()=>r.quarantinePhysical(t)];
  const out=Array(3);await Promise.all(order.map(i=>Promise.resolve().then(()=>{out[i]=ops[i]()})));
  const terminal=order.find(i=>i!==0),cancel=order[0]===0;
  assert.deepEqual(out,[cancel,terminal===1,terminal===2]);
  assert.equal(r.settlePhysical(old),false);assert.equal(r.tryRetire(),false);
  assert.deepEqual(r.snapshot().physical,{capacity:2,live:1,cancelled:0,quarantine:Number(terminal===2),failed:terminal===2});
  for(const op of ops)assert.equal(op(),false);
  assert.equal(r.settlePhysical(peer),terminal===1);assert.equal(r.tryRetire(),terminal===1);histories++;
 }
 assert.equal(histories,384);console.log('PHYSICAL_SERIAL_PRODUCT_PASS histories=384 stale=384 peer=384');
});
