import test from 'node:test';
import assert from 'node:assert/strict';
import {ProtocolMailboxV1 as Box} from '../src/protocol-mailbox-v1.mjs';
const rules=[{from:'start',request:'go',to:'done',reply:'int'}];
const box=(slots=3,bytes=3)=>new Box(slots,bytes,'start','done',16,1000n,rules);
const send=(b,n=0)=>b.submit(b.open(),'go',new Uint8Array(n).fill(7));
test('empty charge is retained through callback, cancellation, and STOP',()=>{
  const b=box(2,1),other=box(2,1);
  const a=send(b),f=send(other);
  assert.equal(a.status,'admitted');assert.equal(b.cancel(f.pending),'REJECTED');
  assert.equal(send(b).status,'not_admitted');
  assert.equal(b.dispatchOne(payload=>{
    assert.equal(payload.length,0);
    assert.equal(b.stats().bytes,1);assert.equal(send(b).status,'not_admitted');
    assert.equal(b.dispatchOne(()=>{throw Error('nested');}).status,'busy');
    b.stop();assert.equal(b.readyForRetirement(),false);assert.equal(b.cancel(a.pending),'REJECTED');
    return 'int';
  }).status,'cancelled');
  assert.equal(b.readyForRetirement(),true);assert.equal(send(b).status,'closed');
  other.stop();assert.equal(other.readyForRetirement(),true);
});
test('queued cancellation holds charge, copy isolates source, and faults release only on return',()=>{
  const b=box(3,2),data=new Uint8Array([7,8]);
  const a=b.submit(b.open(),'go',data);data.fill(0);
  assert.equal(send(b).status,'not_admitted');
  assert.throws(()=>b.dispatchOne(p=>{assert.deepEqual([...p],[7,8]);throw Error('fault');}),/fault/);
  assert.equal(b.cancel(a.pending),'REJECTED');assert.equal(b.stats().bytes,0);
  const c=send(b),d=send(b);assert.equal(b.cancel(c.pending),'OUTCOME_UNKNOWN');
  assert.equal(send(b).status,'not_admitted');
  assert.equal(b.dispatchOne(()=>{throw Error('cancelled');}).status,'cancelled');
  assert.equal(b.stats().bytes,1);assert.equal(b.dispatchOne(()=> 'wrong').status,'reply_rejected');
  assert.equal(b.cancel(d.pending),'REJECTED');
  const e=send(b);assert.throws(()=>b.dispatchOne(()=>null),/synchronous/);
  assert.equal(b.cancel(e.pending),'REJECTED');assert.equal(b.stats().bytes,0);
  const h=b.open();assert.throws(()=>b.submit(h,'go',new Uint8Array(new SharedArrayBuffer(1))),/owned/);
  assert.equal(b.abort(h),false);assert.equal(b.stats().bytes,0);
  assert.equal(send(b).status,'admitted');const done=b.dispatchOne(()=> 'int');
  assert.equal(done.status,'delivered');assert.equal(b.complete(done.successor),true);
  b.stop();assert.equal(b.readyForRetirement(),true);
});
test('deterministic histories against independent queue oracle',()=>{
  let transitions=0,cancellations=0,denials=0,stops=0;
  for(let seed=1;seed<=2048;seed++){
    const slots=1+seed%4,cap=1+seed%7,b=box(slots,cap),q=[],dead=[];
    let rng=seed,closed=false,bytes=0;
    const rand=n=>{rng^=rng<<13;rng^=rng>>>17;rng^=rng<<5;return (rng>>>0)%n;};
    for(let step=0;step<48;step++){
      const op=step===40?4:rand(5);
      if(op===0||op===1){
        const n=rand(5),charge=Math.max(1,n),r=send(b,n);
        if(closed){assert.equal(r.status,'closed');denials++;}
        else if(q.length===slots||charge>cap-bytes){assert.equal(r.status,'not_admitted');denials++;}
        else{assert.equal(r.status,'admitted');q.push({p:r.pending,n,charge,cancelled:false});bytes+=charge;}
      }else if(op===2){
        const e=q.length?q[rand(q.length)]:{p:dead.at(-1)};
        const ok=q.includes(e)&&!e.cancelled;
        assert.equal(b.cancel(e.p),ok?'OUTCOME_UNKNOWN':'REJECTED');
        if(ok){e.cancelled=true;cancellations++;}
      }else if(op===3){
        const e=q.shift();
        const result=b.dispatchOne(p=>{assert(e&&!e.cancelled);assert.equal(p.length,e.n);assert.equal(b.stats().bytes,bytes);assert.equal(b.stats().active,1);return 'int';});
        if(closed)assert.equal(result.status,'closed');
        else if(!e)assert.equal(result.status,'idle');
        else{bytes-=e.charge;dead.push(e.p);assert.equal(result.status,e.cancelled?'cancelled':'delivered');if(result.successor)assert(b.complete(result.successor));}
      }else{
        b.stop();closed=true;bytes=0;q.length=0;stops++;
      }
      assert.deepEqual(b.stats(),{queued:q.length,active:0,bytes,closed});
      assert.equal(b.readyForRetirement(),closed);
      transitions++;
    }
  }
  assert(transitions===98304&&cancellations>0&&denials>0&&stops>0);
  console.log('PROTOCOL_MAILBOX_PARITY_PASS histories=2048 transitions='+transitions+' cancellations='+cancellations+' denials='+denials+' stops='+stops);
});
