// Trusted single-agent synchronous host composition; no OS/device/GC fence.
// Callbacks must not retain the borrowed payload, suspend, or start unfenced work.
import {ProtocolSessionLedgerV1} from './protocol-session-ledger-v1.mjs';
const MAX_MESSAGE=1024*1024;
const lengthOf=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype),'byteLength').get;
const bufferOf=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype),'buffer').get;
export class ProtocolMailboxV1 {
  #ledger; #queue=[]; #active=null; #closed=false; #slots; #capacity; #bytes=0;
  constructor(slots,capacity,initial,terminal,sessions,limit,rules){
    if(!Number.isSafeInteger(slots)||slots<1||slots>4096||
       !Number.isSafeInteger(capacity)||capacity<1||capacity>16*MAX_MESSAGE)throw new RangeError('bounds');
    this.#slots=slots;this.#capacity=capacity;
    this.#ledger=new ProtocolSessionLedgerV1(initial,terminal,sessions,limit,rules);
  }
  open(){return this.#closed?null:this.#ledger.open();}
  complete(h){return !this.#closed&&this.#ledger.complete(h);}
  abort(h){return !this.#closed&&this.#ledger.abort(h);}
  stats(){return {queued:this.#queue.length,active:Number(this.#active!==null),bytes:this.#bytes,closed:this.#closed};}
  submit(h,request,payload){
    if(this.#closed)return {status:'closed',pending:null};
    const p=this.#ledger.prepare(h,request);
    if(!p)return {status:'invalid',pending:null};
    try{
      if(!(payload instanceof Uint8Array)||Object.getPrototypeOf(payload)!==Uint8Array.prototype||
         !(bufferOf.call(payload) instanceof ArrayBuffer))throw new TypeError('trusted owned byte view required');
      const length=lengthOf.call(payload),charge=Math.max(1,length);
      if(length>MAX_MESSAGE||this.#queue.length+Number(this.#active!==null)>=this.#slots||
         charge>this.#capacity-this.#bytes){
        if(this.#ledger.cancel_outcome(p)!=='NOT_ADMITTED')throw Error('ledger invariant');
        return {status:'not_admitted',pending:null};
      }
      // TypedArray copy checks detachment and never reads the caller's iterator.
      const value=new Uint8Array(payload);
      if(value.length!==length)throw Error('extent changed');
      this.#queue.push({p,value,charge,cancelled:false});this.#bytes+=charge;
    }catch(e){
      if(this.#ledger.cancel_outcome(p)!=='NOT_ADMITTED')throw Error('ledger invariant',{cause:e});
      throw e;
    }
    if(!this.#ledger.admit(p))throw Error('ledger invariant');
    return {status:'admitted',pending:p};
  }
  cancel(p){
    const e=this.#active?.p===p?this.#active:this.#queue.find(x=>x.p===p);
    if(!e||e.cancelled)return 'REJECTED';
    const result=this.#ledger.cancel_outcome(p);
    if(result==='REJECTED')throw Error('ledger invariant');
    e.cancelled=true;return result;
  }
  #release(e){e.value.fill(0);e.value=null;this.#bytes-=e.charge;}
  stop(){
    if(this.#closed)return;
    this.#closed=true;
    for(const e of this.#queue){if(!e.cancelled)this.cancel(e.p);this.#release(e);}
    this.#queue.length=0;
    if(this.#active&&!this.#active.cancelled)this.cancel(this.#active.p);
    this.#ledger.restart();
  }
  readyForRetirement(){return this.#closed&&this.#active===null&&this.#queue.length===0&&this.#bytes===0;}
  dispatchOne(handler){
    if(this.#active)return {status:'busy',successor:null};
    if(this.#closed)return {status:'closed',successor:null};
    if(!this.#queue.length)return {status:'idle',successor:null};
    if(typeof handler!=='function')throw new TypeError('handler');
    const e=this.#queue.shift();
    if(e.cancelled){this.#release(e);return {status:'cancelled',successor:null};}
    this.#active=e;
    let outcome={status:'cancelled',successor:null};
    try{
      const reply=handler(e.value);
      if(typeof reply!=='string')throw new TypeError('synchronous reply type required');
      if(!e.cancelled){
        if(!this.#ledger.commit(e.p))throw Error('ledger invariant');
        const successor=this.#ledger.reply(e.p,reply);
        if(successor)outcome={status:'delivered',successor};
        else{
          if(this.#ledger.cancel_outcome(e.p)!=='COMMITTED')throw Error('ledger invariant');
          outcome={status:'reply_rejected',successor:null};
        }
      }
      return outcome;
    }catch(err){
      if(!e.cancelled)this.#ledger.cancel_outcome(e.p);
      throw err;
    }finally{
      // Logical callback-return fence only; does not prove allocation reclamation.
      this.#release(e);this.#active=null;
    }
  }
}
