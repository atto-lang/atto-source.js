import test from 'node:test';
import assert from 'node:assert/strict';
import {Mailbox} from '../src/actor-adt-mailbox-v1.mjs';
import {encode} from '../src/actor-adt-data-wire-v1.mjs';

// Independent per-identity disposition model; every generated value is unique.
test('seeded mixed-size identity histories conserve every admission',()=>{
 const coverage={reserve:0,commit:0,rollback:0,deliver:0,discard:0,close:0,abort:0,full:0,stale:0};
 for(const [slots,cap] of [[2,30],[4,64]])for(let seed=1;seed<=2048;seed++){
  let rng=(seed*2654435761)>>>0,closed=false,next=0;
  const rand=n=>{rng^=rng<<13;rng^=rng>>>17;rng^=rng<<5;return (rng>>>0)%n;};
  const m=new Mailbox(slots,cap),foreign=new Mailbox(slots,cap);
  const foreignTicket=foreign.reserve(encode({kind:'none'}));
  const records=[],pending=new Map(),queue=[],accepted=new Set(),delivered=new Set(),discarded=new Set();
  const bytes=()=>[...pending.values(),...queue].reduce((sum,x)=>sum+x.bytes,0);
  const reject=(act,reason)=>{const before=m.stats();assert.throws(act,reason);assert.deepEqual(m.stats(),before);};
  const settle=(set,r)=>{assert(accepted.has(r.id));assert(!delivered.has(r.id)&&!discarded.has(r.id));set.add(r.id);};
  for(let step=0;step<64;step++){
   const op=step===48?(seed%2?6:7):step===60?7:rand(6);
   if(op<=1){
    const id=++next,value=id%2?{kind:'ok',value:BigInt(id)}:{kind:'err',value:'id:'+id+':'+ 'x'.repeat(rand(24))};
    const size=value.kind==='ok'?15:9+value.value.length,frame=encode(value);
    assert.equal(frame.length,size);
    if(closed)reject(()=>m.reserve(frame),/closed/);
    else if(pending.size+queue.length>=slots||bytes()+size>cap){reject(()=>m.reserve(frame),/full/);coverage.full++;}
    else{const ticket=m.reserve(frame),r={id,value,bytes:size,ticket};records.push(r);pending.set(id,r);coverage.reserve++;frame.fill(0);}
   }else if(op===2||op===3){
    const live=[...pending.values()];
    const r=live.length&&rand(2)===0?live[rand(live.length)]:records.length?records[rand(records.length)]:null;
    const ticket=r?r.ticket:foreignTicket,act=()=>op===2?m.commit(ticket):m.rollback(ticket);
    if(op===2&&closed)reject(act,/closed/);
    else if(!r||!pending.has(r.id)){reject(act,/ticket/);coverage.stale++;}
    else{act();pending.delete(r.id);if(op===2){assert(!accepted.has(r.id));accepted.add(r.id);queue.push(r);coverage.commit++;}else coverage.rollback++;}
   }else if(op===4){
    const r=queue.shift();
    if(r){assert.deepEqual(m.poll(),{kind:'message',value:r.value});settle(delivered,r);coverage.deliver++;}
    else assert.deepEqual(m.poll(),{kind:closed?'closed_drained':'open_empty'});
   }else if(op===5){
    reject(()=>m.rollback(foreignTicket),/ticket/);coverage.stale++;
   }else if(op===6){m.close();closed=true;pending.clear();coverage.close++;}
   else{
    assert.equal(m.abort(),queue.length);
    for(const r of queue){settle(discarded,r);coverage.discard++;}
    queue.length=0;pending.clear();closed=true;coverage.abort++;
   }
   assert.deepEqual(m.stats(),{reserved:pending.size,queued:queue.length,bytes:bytes(),closed});
   const partition=new Set([...delivered,...discarded,...queue.map(r=>r.id)]);
   assert.equal(partition.size,delivered.size+discarded.size+queue.length);
   assert.deepEqual([...partition].sort((a,b)=>a-b),[...accepted].sort((a,b)=>a-b));
  }
  assert.equal(m.abort(),0);assert.equal(m.stats().bytes,0);
  assert.deepEqual(m.poll(),{kind:'closed_drained'});
  const replacement=new Mailbox(slots,cap);
  for(const r of records){assert.throws(()=>replacement.commit(r.ticket),/ticket/);assert.throws(()=>replacement.rollback(r.ticket),/ticket/);}
  assert.deepEqual(replacement.stats(),{reserved:0,queued:0,bytes:0,closed:false});
 }
 for(const [name,n] of Object.entries(coverage))assert(n>0,'vacuous operation '+name);
 console.log('IDENTITY_HISTORY_PASS|histories=4096|transitions=262144|coverage='+JSON.stringify(coverage));
});
