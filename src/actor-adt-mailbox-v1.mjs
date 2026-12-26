// Serialized trusted-host DATA copy mailbox. No guest/runtime authority.
import {decodeWithExtent} from './actor-adt-data-wire-v1.mjs';
const maxTicket=(1n<<64n)-1n;
export class Mailbox {
  #pending=new Map(); #queued; #head=0; #count=0; #bytes=0; #closed=false; #serial=0n;
  #slots; #capacity;
  #readers = new Set();
  #notificationQueued = false;
  #notificationFailure = null;
  get pendingReaders(){return this.#readers.size;}
  get notificationFailure(){return this.#notificationFailure;}
  // Advisory DATA readiness only. Defer until commit/abort has completed.
  // A select must poll again under its arbiter before claiming a message.
  subscribeReadable(notify){
    if(typeof notify!=='function')throw new TypeError('mailbox callback required');
    if(this.#readers.size>=4096)throw new RangeError('mailbox waiter capacity exhausted');
    const entry={notify};
    this.#readers.add(entry);
    if(this.#count||this.#closed)this.#signal();
    return Object.freeze({close:()=>this.#readers.delete(entry)});
  }
  #signal(){
    if(!this.#readers.size||this.#notificationQueued)return;
    this.#notificationQueued=true;
    queueMicrotask(()=>{
      this.#notificationQueued=false;
      for(const entry of [...this.#readers]){
        if(!this.#count&&!this.#closed)break;
        if(!this.#readers.has(entry))continue;
        try{entry.notify();}catch(error){this.#notificationFailure??=error;}
      }
    });
  }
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
    this.#count++;this.#pending.delete(ticket);this.#signal();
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
    this.#closed=true;for(const entry of this.#pending.values())this.#bytes-=entry.length;this.#pending.clear();this.#signal();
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

// Exclusive serialized preloaded DATA scheduler. The trace cannot add work or
// supply eligibility; no production worker, guest completion or sandbox claim.
export class ScopedReplayScheduler {
  #boxes=[]; #expected; #consumed=0; #failed=false; #finished=false; #busy=false;
  constructor(scopes,expectedSteps){
    if(!Array.isArray(scopes)||scopes.length<1||scopes.length>64||
       !Number.isSafeInteger(expectedSteps)||expectedSteps<0||expectedSteps>65536)
      throw new RangeError('schedule bounds');
    const receivers=new Set();
    for(const scope of scopes){
      const {receiver,incarnation,slots,capacity,budget,records}=scope;
      if(receivers.has(receiver)||!Array.isArray(records)||records.length>slots)
        throw new RangeError('schedule scope');
      receivers.add(receiver);
      const box=new ScopedMailbox(receiver,incarnation,slots,capacity,budget);
      for(const record of records){
        const ticket=box.reserve(record.id,record.frame);
        if(record.commit===true)box.commit(ticket);
        else if(record.commit!==false)throw new RangeError('commit flag');
      }
      this.#boxes.push(box);
    }
    this.#expected=expectedSteps;
  }
  #ready(){
    if(this.#busy)throw new Error('reentrant schedule');
    if(this.#failed)throw new Error('poisoned schedule');
    if(this.#finished)throw new Error('finished schedule');
  }
  #heads(){
    const heads=[];
    for(const box of this.#boxes){
      const head=box.replayHead();
      if(head.kind==='message')heads.push({box,head});
    }
    heads.sort((a,b)=>{
      for(const field of identityFields){
        if(a.head.id[field]<b.head.id[field])return -1;
        if(a.head.id[field]>b.head.id[field])return 1;
      }
      return 0;
    });
    return heads;
  }
  enabled(){this.#ready();return this.#heads().map(x=>x.head.id);}
  consumed(){return this.#consumed;}
  step(ordinal,expectedEnabled,chosen,expectedValue){
    this.#ready();this.#busy=true;
    try{
      if(ordinal!==this.#consumed||ordinal>=this.#expected||
         !Array.isArray(expectedEnabled)||expectedEnabled.length>this.#boxes.length)
        throw new Error('ordinal or bounds');
      // Snapshot caller descriptors while nested scheduling is prohibited.
      const keys=[];
      for(let i=0;i<expectedEnabled.length;i++)
        keys.push(identityKey(copyIdentity(Object.getOwnPropertyDescriptor(expectedEnabled,String(i))?.value)));
      const selected=identityKey(copyIdentity(chosen));
      const value={kind:Object.getOwnPropertyDescriptor(expectedValue??{},'kind')?.value,
        value:Object.getOwnPropertyDescriptor(expectedValue??{},'value')?.value};
      const heads=this.#heads();
      if(heads.length!==keys.length||heads.some((x,i)=>identityKey(x.head.id)!==keys[i]))
        throw new Error('enabled set');
      const target=heads.find(x=>identityKey(x.head.id)===selected);
      if(!target||!matchesValue(target.head.value,value))throw new Error('selection or payload');
      const result=target.box.replayPoll(target.head);
      if(result.kind!=='message')throw new Error('unexpected dispatch');
      this.#consumed++;return result;
    }catch(error){this.#failed=true;throw new Error('schedule divergence',{cause:error});}
    finally{this.#busy=false;}
  }
  finish(){
    this.#ready();
    if(this.#consumed!==this.#expected||this.#boxes.some(b=>{
      const s=b.stats();return s.queued!==0||s.reserved!==0||s.bytes!==0;
    })){this.#failed=true;throw new Error('schedule divergence');}
    this.#finished=true;
  }
}
