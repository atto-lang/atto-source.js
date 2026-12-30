import test from 'node:test';
import assert from 'node:assert/strict';
import {RetirementMailbox} from '../src/actor-retirement-mailbox-v1.mjs';
import {encode} from '../src/actor-adt-data-wire-v1.mjs';
const frame=id=>encode({kind:'ok',value:BigInt(id)});
const enqueue=(m,id)=>m.commit(m.reserve(frame(id)));

test('handler capacity fences dequeue; graceful close drains before retirement',()=>{
 const m=new RetirementMailbox(3,45,2);
 enqueue(m,1);enqueue(m,2);const pending=m.reserve(frame(3));
 const first=m.dispatch();assert.equal(first.value.value,1n);
 const io=m.launchIo(first.handler);m.close();
 assert.throws(()=>m.commit(pending),/closed/);assert.throws(()=>m.rollback(pending),/ticket/);
 const before=m.stats();assert.deepEqual(m.dispatch(),{kind:'obligation_full'});assert.deepEqual(m.stats(),before);
 assert.equal(m.tryRetire(),false);m.finishHandler(first.handler);
 const second=m.dispatch();assert.equal(second.value.value,2n);assert.deepEqual(m.dispatch(),{kind:'closed_drained'});
 assert.equal(m.stats().obligations.closing,true);assert.equal(m.tryRetire(),false);
 m.finishHandler(second.handler);m.completeIo(io);assert.equal(m.tryRetire(),false);
 m.startCallback(io);const descendant=m.launchIo(io);m.finishHandler(io);assert.equal(m.tryRetire(),false);
 m.completeIo(descendant);m.startCallback(descendant);m.finishHandler(descendant);assert.equal(m.tryRetire(),true);
 assert.throws(()=>m.completeIo(descendant),/obligation/);assert.throws(()=>m.reserve(frame(4)),/closed/);
});

test('abort drops only queued DATA, not active handler or physical I/O obligations',()=>{
 const m=new RetirementMailbox(2,30,2),foreign=new RetirementMailbox(2,30,2);
 enqueue(m,1);enqueue(m,2);enqueue(foreign,3);
 const h=m.dispatch().handler,io=m.launchIo(h),other=foreign.dispatch().handler;
 assert.equal(m.abort(),1);assert.equal(m.abort(),0);assert.equal(m.tryRetire(),false);
 const before=m.stats();assert.throws(()=>m.finishHandler(other),/obligation/);assert.deepEqual(m.stats(),before);
 m.finishHandler(h);assert.equal(m.tryRetire(),false);m.completeIo(io);assert.equal(m.tryRetire(),false);
 m.startCallback(io);m.finishHandler(io);assert.equal(m.tryRetire(),true);
});

test('composed histories match independent queue and identity oracle',()=>{
 const counts=new Array(12).fill(0);
 for(let seed=1;seed<=2048;seed++){
  const m=new RetirementMailbox(3,45,2),q=[],pending=[],obligations=[];
  let rng=seed,closed=false,retired=false,id=0;
  const rand=n=>{rng^=rng<<13;rng^=rng>>>17;rng^=rng<<5;return (rng>>>0)%n;};
  for(let step=0;step<64;step++){
   const op=step===40?9:rand(12),r=pending.length?pending[rand(pending.length)]:{ticket:{},stage:'dead'},o=obligations.length?obligations[rand(obligations.length)]:{ticket:{},stage:'dead'};
   const p=pending.filter(x=>x.stage==='pending').length,live=obligations.filter(x=>x.stage!=='dead').length;
   const before=m.stats(),deny=(fn,re)=>{assert.throws(fn,re);assert.deepEqual(m.stats(),before);};
   counts[op]++;
   if(op===0){if(closed)deny(()=>m.reserve(frame(id)),/closed/);else if(p+q.length===3)deny(()=>m.reserve(frame(id)),/full/);else{++id;pending.push({ticket:m.reserve(frame(id)),stage:'pending',id});}}
   else if(op===1){if(closed)deny(()=>m.commit(r.ticket),/closed/);else if(r.stage!=='pending')deny(()=>m.commit(r.ticket),/ticket/);else{m.commit(r.ticket);r.stage='dead';q.push(r.id);}}
   else if(op===2){if(r.stage!=='pending')deny(()=>m.rollback(r.ticket),/ticket/);else{m.rollback(r.ticket);r.stage='dead';}}
   else if(op===3){const out=m.dispatch();if(!q.length)assert.deepEqual(out,{kind:closed?'closed_drained':'open_empty'});else if(live===2){assert.deepEqual(out,{kind:'obligation_full'});assert.deepEqual(m.stats(),before);}else{assert.equal(out.kind,'message');assert.equal(out.value.value,BigInt(q.shift()));obligations.push({ticket:out.handler,stage:'handler'});}}
   else if(op===4){if(o.stage!=='handler')deny(()=>m.launchIo(o.ticket),/obligation/);else if(live===2)deny(()=>m.launchIo(o.ticket),/full/);else obligations.push({ticket:m.launchIo(o.ticket),stage:'io'});}
   else if(op===5){if(o.stage!=='io')deny(()=>m.completeIo(o.ticket),/obligation/);else{m.completeIo(o.ticket);o.stage='callback';}}
   else if(op===6){if(o.stage!=='callback')deny(()=>m.startCallback(o.ticket),/obligation/);else{m.startCallback(o.ticket);o.stage='handler';}}
   else if(op===7){if(o.stage!=='handler')deny(()=>m.finishHandler(o.ticket),/obligation/);else{m.finishHandler(o.ticket);o.stage='dead';}}
   else if(op===8||op===9){m.close();closed=true;for(const r of pending)r.stage='dead';}
   else if(op===10){assert.equal(m.abort(),q.length);q.length=0;closed=true;for(const r of pending)r.stage='dead';}
   else {const eligible=closed&&!q.length&&live===0;assert.equal(m.tryRetire(),eligible);if(eligible)retired=true;}
   const p2=pending.filter(x=>x.stage==='pending').length,count=s=>obligations.filter(x=>x.stage===s).length;
   assert.deepEqual(m.stats(),{mailbox:{reserved:p2,queued:q.length,bytes:15*(p2+q.length),closed},obligations:{handlers:count('handler'),io:count('io'),callbacks:count('callback'),closing:closed&&!q.length,retired}});
  }
 }
 assert(counts.every(x=>x>0));console.log('COMPOSED_RETIREMENT_PASS|histories=2048|transitions=131072|guest=no');
});
