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
    this.#pending.set(ticket,{length,value});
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
