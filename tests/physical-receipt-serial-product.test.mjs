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

const gate=()=>{let release;const promise=new Promise(r=>release=r);return {promise,release}};
const make=()=>new R({maxPools:1,maxStorageBytes:8,obligationLimit:2,ioByteLimit:8,physicalCapacity:1});
test('retirement observer preserves independent callback debt', {timeout:30000}, async()=>{
 for(let round=0;round<128;round++){
  const r=make(),p=r.register(1,8),h=r.beginHandler(),ticket=r.enrollPhysical();
  assert.ok(ticket);const w=r.launch(p,h,b=>{b[0]=42});
  r.close();r.finishHandler(h);await w.ready;
  const entered=gate(),hold=gate();
  const settled=w.settle(async (b)=>{entered.release();await hold.promise;assert.equal(b[0],42)});
  try{
   await entered.promise;
   assert.equal(r.settlePhysical(ticket),true);assert.equal(r.tryRetire(),false);
   const s=r.snapshot();assert.equal(s.retired,false);assert.equal(s.ioBytes,8);
   assert.equal(s.pools[0].leased,1);assert.equal(s.pools[0].storageBytes,8);
   assert.deepEqual(s.physical,{capacity:1,live:0,cancelled:0,quarantine:0,failed:false});
  }finally{hold.release();await settled}
  assert.equal(r.tryRetire(),true);const s=r.snapshot();
  assert.equal(s.retired,true);assert.equal(s.ioBytes,0);assert.equal(s.pools[0].storageBytes,0);
  assert.equal(r.settlePhysical(ticket),false);
 }
 console.log('RETIREMENT_OBSERVER_CALLBACK_PASS histories=128');
});
test('last receipt and retirement observer microtask order product',async()=>{
 for(const quarantine of [false,true])for(const terminalFirst of [false,true])for(let round=0;round<64;round++){
  const r=make(),ticket=r.enrollPhysical();assert.ok(ticket);
  assert.equal(r.cancelPhysical(ticket),true);r.close();assert.equal(r.tryRetire(),false);
  let done,terminal;
  const settle=()=>{terminal=quarantine?r.quarantinePhysical(ticket):r.settlePhysical(ticket)};
  const observe=()=>{done=r.tryRetire();if(done){const s=r.snapshot();assert.equal(s.retired,true);assert.deepEqual(s.physical,{capacity:1,live:0,cancelled:0,quarantine:0,failed:false})}};
  await Promise.all((terminalFirst?[settle,observe]:[observe,settle]).map(f=>Promise.resolve().then(f)));
  assert.equal(terminal,true);assert.equal(done,terminalFirst&&!quarantine);
  assert.equal(r.tryRetire(),!quarantine);assert.equal(r.tryRetire(),!quarantine);
  assert.equal(r.snapshot().retired,!quarantine);
  assert.equal(r.settlePhysical(ticket),false);assert.equal(r.quarantinePhysical(ticket),false);
 }
 console.log('RETIREMENT_OBSERVER_TERMINAL_PASS histories=256');
});
