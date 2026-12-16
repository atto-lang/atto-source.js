import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {CheckedAtomicI64Cell as Cell} from '../src/checked-atomic-i64-cell-v1.mjs';
if(!isMainThread){
  const c=new Cell(workerData);
  parentPort.postMessage(c.notify_all());
}else{
  const make=()=>new Cell(new SharedArrayBuffer(8));
  // V8 native waitAsync does not itself keep a Node process alive.
  async function keepalive(fn){
    const timer=setInterval(()=>{},50);
    try{await fn();}finally{clearInterval(timer);}
  }
  test('immediate mismatch, zero timeout, invalid admission and exhaustion',async()=>{
    const c=make(),s=c.create_wait_slot(2);
    for(const t of [-1,NaN,Infinity,1.5,60001])assert.throws(()=>s.wait_async(0n,t));
    assert.throws(()=>s.wait_async(0,10));assert.throws(()=>c.create_wait_slot(0));
    const a=s.wait_async(1n,100);
    assert.equal(a.generation,1);assert.equal(await a.outcome,'mismatch');await a.retired;
    assert.equal(a.cancel(),false);
    const b=s.wait_async(0n,0);
    assert.equal(b.generation,2);assert.equal(await b.outcome,'timeout');await b.retired;
    assert.throws(()=>s.wait_async(0n,1),/exhausted/);
  });
  test('pre-park notification and stale cancellation',async()=>{
    const c=make(),s=c.create_wait_slot(3);
    assert.equal(c.notify_all(),0);
    const a=s.wait_async(0n,2000);
    assert.throws(()=>s.wait_async(0n,1),/retired/);
    assert.equal(c.notify_all(),1);
    assert.equal(await a.outcome,'notified');await a.retired;
    const b=s.wait_async(0n,2000);
    assert.equal(a.cancel(),false);
    assert.equal(c.notify_all(),1);
    assert.equal(await b.outcome,'notified');await b.retired;
    assert.equal(c.notify_all(),0);
  });
  test('cancel logical outcome precedes native retirement; no reuse until ack',async()=>keepalive(async()=>{
    const c=make(),s=c.create_wait_slot(2),a=s.wait_async(0n,2000);
    assert.equal(a.cancel(),true);assert.equal(a.cancel(),false);
    assert.equal(await a.outcome,'cancelled');
    assert.throws(()=>s.wait_async(0n,1),/retired/);
    assert.equal(c.notify_all(),1);
    await a.retired;assert.equal(await a.outcome,'cancelled');
    const b=s.wait_async(0n,20);
    assert.equal(a.cancel(),false);
    assert.equal(await b.outcome,'timeout');await b.retired;
    assert.equal(c.notify_all(),0);
  }));
  test('native notification versus cancellation: JS delivery arbitrates',async()=>{
    const c=make(),s=c.create_wait_slot(),a=s.wait_async(0n,2000);
    assert.equal(c.notify_all(),1);
    assert.equal(a.cancel(),true);
    assert.equal(await a.outcome,'cancelled');await a.retired;
  });
  test('cross-worker notify and event-loop progress while waiting',async()=>keepalive(async()=>{
    const buffer=new SharedArrayBuffer(8),c=new Cell(buffer),s=c.create_wait_slot(),a=s.wait_async(0n,5000);
    let turns=0;await new Promise(r=>setImmediate(()=>{turns++;r();}));assert.equal(turns,1);
    const w=new Worker(new URL(import.meta.url),{workerData:buffer});
    try{
      const count=await new Promise((resolve,reject)=>{w.once('message',resolve);w.once('error',reject);w.once('exit',code=>{if(code!==0)reject(Error('worker exit '+code));});});
      assert.equal(count,1);
      assert.equal(await a.outcome,'notified');await a.retired;
    }finally{await w.terminate();}
  }));
  test('concurrent slots and repeated generations preserve receipts',async()=>{
    const c=make(),slots=Array.from({length:4},()=>c.create_wait_slot(32));
    for(let g=1;g<=32;g++){
      const waits=slots.map(s=>s.wait_async(0n,2000));
      assert(waits.every(w=>w.generation===g));
      assert.equal(waits[0].cancel(),true);
      assert.equal(c.notify_all(),4);
      assert.deepEqual(await Promise.all(waits.map(w=>w.outcome)),['cancelled','notified','notified','notified']);
      await Promise.all(waits.map(w=>w.retired));
      assert.equal(c.notify_all(),0);
    }
    for(const s of slots)assert.throws(()=>s.wait_async(0n,1),/exhausted/);
    console.log('PASS 128 native registrations, 32 cancelled, 96 notified, all retired');
  });
}
