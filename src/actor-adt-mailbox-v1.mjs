// Serialized trusted-host DATA copy mailbox. No guest/runtime authority.
import {decodeWithExtent} from './actor-adt-data-wire-v1.mjs';
const maxTicket=(1n<<64n)-1n;
export class Mailbox {
  #pending=new Map(); #queued; #head=0; #count=0; #bytes=0; #closed=false; #serial=0n;
  #slots; #capacity;
  constructor(slots,capacity){
    if(!Number.isSafeInteger(slots)||slots<1||slots>4096||
       !Number.isSafeInteger(capacity)||capacity<7||capacity>4096*265)throw new RangeError('bounds');
    this.#slots=slots;this.#capacity=capacity;
    this.#queued=new Array(slots).fill(undefined);
  }
  stats(){return {reserved:this.#pending.size,queued:this.#count,bytes:this.#bytes,closed:this.#closed};}
  // Stable logical mailbox observation; not handler or physical I/O retirement.
  closedAndDrained(){return this.#closed&&this.#pending.size===0&&this.#count===0&&this.#bytes===0;}
  // Coherent diagnostic credits in this serialized host adapter, not an admission lease.
  resourceSnapshot(){
    const reserved=this.#pending.size,queued=this.#count,bytes=this.#bytes;
    return {slotCapacity:this.#slots,freeSlots:this.#slots-reserved-queued,
      byteCapacity:this.#capacity,freeBytes:this.#capacity-bytes,reserved,queued,bytes,
      closed:this.#closed,drained:this.#closed&&reserved===0&&queued===0&&bytes===0,
      ticketExhausted:this.#serial===maxTicket};
  }
  reserve(frame){
    if(this.#closed)throw new Error('closed');
    const {length,value}=decodeWithExtent(frame);
    if(this.#pending.size+this.#count>=this.#slots||length>this.#capacity-this.#bytes)throw new Error('full');
    if(this.#serial===maxTicket)throw new Error('exhausted');
    const ticket=Object.freeze({});
    this.#pending.set(ticket,{length,value,ticket});
    this.#serial++;this.#bytes+=length;return ticket;
  }
  #entry(ticket){
    const entry=this.#pending.get(ticket);if(!entry)throw new Error('ticket');return entry;
  }
  commit(ticket){
    if(this.#closed)throw new Error('closed');
    const entry=this.#entry(ticket);
    this.#queued[(this.#head+this.#count)%this.#slots]=entry;
    this.#count++;this.#pending.delete(ticket);
  }
  rollback(ticket){
    const entry=this.#entry(ticket);this.#pending.delete(ticket);this.#bytes-=entry.length;
  }
  // Clear the consumed reference before reusing the fixed-capacity slot.
  #dequeue(){
    if(!this.#count)return undefined;
    const entry=this.#queued[this.#head];
    this.#queued[this.#head]=undefined;
    this.#head=(this.#head+1)%this.#slots;
    this.#count--;this.#bytes-=entry.length;
    return entry;
  }
  // Snapshot actual committed ticket and value; no queue storage escapes.
  peekCommitted(){
    if(!this.#count)return {kind:this.#closed?'closed_drained':'open_empty'};
    const entry=this.#queued[this.#head];
    return {kind:'message',ticket:entry.ticket,value:{...entry.value}};
  }
  // Dequeue is not handler completion, durable settlement or application ACK.
  poll(){
    if(!this.#count)return {kind:this.#closed?'closed_drained':'open_empty'};
    const result={kind:'message',value:this.#queued[this.#head].value};
    this.#dequeue();return result;
  }
  receive(){return this.#dequeue()?.value;}
  // Graceful close retains committed DATA. Forced abort discards it.
  // The count is not a per-message settlement receipt.
  abort(){
    this.close();
    const discarded=this.#count;
    while(this.#count)this.#dequeue();
    return discarded;
  }
  close(){
    this.#closed=true;for(const entry of this.#pending.values())this.#bytes-=entry.length;this.#pending.clear();
  }
}


// Serialized trusted-host logical identity. No scheduler/tenant authentication.
// A bounded tombstone ledger deliberately fails closed; production reclamation
// and globally unique identity issuance remain outside this adapter.
const identityFields=['sender','senderIncarnation','sequence','receiver','receiverIncarnation'];
function uint64(n){return typeof n==='bigint'&&n>0n&&n<=maxTicket;}
function copyIdentity(id){
  if(id===null||typeof id!=='object')throw new Error('identity');
  const result={};
  for(const key of identityFields){
    const d=Object.getOwnPropertyDescriptor(id,key);
    if(!d||!Object.hasOwn(d,'value')||!uint64(d.value))throw new Error('identity');
    result[key]=d.value;
  }
  return Object.freeze(result);
}
const identityKey=id=>identityFields.map(k=>id[k].toString()).join(':');
function matchesValue(actual,expected){
  return expected!==null&&typeof expected==='object'&&
    actual.kind===expected.kind&&actual.value===expected.value;
}
export class ScopedMailbox {
  #inner; #receiver; #incarnation; #budget; #seen=new Set(); #active=new Map(); #busy=false;
  constructor(receiver,incarnation,slots,capacity,budget){
    if(!uint64(receiver)||!uint64(incarnation)||!Number.isSafeInteger(budget)||budget<1||budget>65536)
      throw new RangeError('identity bounds');
    this.#inner=new Mailbox(slots,capacity);
    this.#receiver=receiver;this.#incarnation=incarnation;this.#budget=budget;
  }
  stats(){return this.#inner.stats();}
  #idle(){if(this.#busy)throw new Error('reentrant mailbox mutation');}
  #exclusive(action){
    this.#idle();this.#busy=true;
    try{return action();}finally{this.#busy=false;}
  }
  reserve(input,frame){return this.#exclusive(()=>this.#reserve(input,frame));}
  #reserve(input,frame){
    const id=copyIdentity(input),key=identityKey(id);
    if(id.receiver!==this.#receiver||id.receiverIncarnation!==this.#incarnation||this.#seen.has(key))
      throw new Error('identity');
    if(this.#seen.size>=this.#budget)throw new Error('budget');
    const ticket=this.#inner.reserve(frame);
    this.#seen.add(key);this.#active.set(ticket,{id,committed:false});
    return ticket;
  }
  commit(ticket){
    this.#idle();
    const entry=this.#active.get(ticket);
    if(!entry||entry.committed)throw new Error('ticket');
    this.#inner.commit(ticket);entry.committed=true;
  }
  rollback(ticket){
    this.#idle();
    this.#inner.rollback(ticket);this.#active.delete(ticket);
  }
  replayHead(){
    const head=this.#inner.peekCommitted();
    if(head.kind!=='message')return head;
    const entry=this.#active.get(head.ticket);
    if(!entry?.committed)throw new Error('identity mapping');
    return {kind:'message',id:{...entry.id},value:head.value};
  }
  replayPoll(expected){return this.#exclusive(()=>this.#replayPoll(expected));}
  #replayPoll(expected){
    // Read the trusted caller's plain data before observing the actual queue.
    // No user-defined property reads occur between the observation and dequeue.
    const kind=Object.getOwnPropertyDescriptor(expected??{},'kind')?.value;
    let id,value;
    if(kind==='message'){
      id=copyIdentity(Object.getOwnPropertyDescriptor(expected,'id')?.value);
      const raw=Object.getOwnPropertyDescriptor(expected,'value')?.value;
      if(raw===null||typeof raw!=='object')throw new Error('replay');
      value={kind:Object.getOwnPropertyDescriptor(raw,'kind')?.value,
        value:Object.getOwnPropertyDescriptor(raw,'value')?.value};
    }
    const actual=this.replayHead();
    if(actual.kind!==kind||(kind==='message'&&
      (identityKey(actual.id)!==identityKey(id)||!matchesValue(actual.value,value))))throw new Error('replay');
    const head=this.#inner.peekCommitted(), result=this.#inner.poll();
    if(head.kind==='message')this.#active.delete(head.ticket);
    return result;
  }
  close(){
    this.#idle();
    this.#inner.close();
    for(const [ticket,entry] of this.#active)if(!entry.committed)this.#active.delete(ticket);
  }
  abort(){this.#idle();const n=this.#inner.abort();this.#active.clear();return n;}
}
