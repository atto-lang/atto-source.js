import {StdinLineProvider} from './stdin-line-provider.mjs';
import {StdinLeaseHost} from './stdin-lease-host.mjs';

// Descriptor-owned async source. Authority and scheduler dispatch are external.
// A cancelled lease is distinct from permanent descriptor revocation.
export class StdinDescriptorBroker {
  #provider; #host; #retirement=null;
  constructor(source,maxRecordBytes=65536,maxChunkBytes=65536) {
    this.#provider=new StdinLineProvider(source,maxRecordBytes,maxChunkBytes);
    this.#host=new StdinLeaseHost(()=>this.#provider.read(),maxRecordBytes);
  }
  get accounting(){return this.#host.accounting;}
  claim(kind){return this.#host.claim(kind);}
  read(token){return this.#host.read(token);}
  reserve(token){return this.#host.reserve(token);}
  release(token){return this.#host.release(token);}
  cancel(token){return this.#host.cancel(token);}
  cancelPending(token){return this.#host.cancelPending(token);}
  revoke(){
    if(!this.#retirement){
      const host=this.#host.revoke();
      const source=this.#provider.close();
      // Both the logical/physical lease and descriptor-owned source must retire.
      this.#retirement=Promise.all([host,source]).then(([,outcome])=>outcome);
    }
    return this.#retirement;
  }
}

// Trusted owner-lane one-shot gate. A promise is notification, not authority.
// Carrier authentication and cross-thread scheduling remain external.
export class StdinReadContinuation {
  #broker; #wait=null; #revoked=false; #retirement=null; #carrierResolve=null;
  constructor(source,recordLimit=65536,chunkLimit=65536){
    this.#broker=new StdinDescriptorBroker(source,recordLimit,chunkLimit);
  }
  #error(code){return Object.freeze({ok:false,code});}
  #owns(token){return this.#wait!==null&&this.#wait.token===token;}
  #clear(){this.#wait=null;this.#carrierResolve?.();this.#carrierResolve=null;}
  #signal(w){if(this.#wait===w&&!w.abandoned&&w.retired&&w.ready)w.notify(true);}
  begin(){
    if(this.#revoked)return this.#error("REVOKED");
    if(this.#wait)return this.#error("READ_BUSY");
    const claim=this.#broker.claim("read");if(!claim.ok)return claim;
    const held=this.#broker.reserve(claim.token);
    if(!held.ok){this.#broker.cancel(claim.token);return held;}
    let notify;const wake=new Promise(r=>notify=r);
    const w={token:claim.token,result:held.result,notify,ready:false,retired:false,abandoned:false};
    this.#wait=w;
    held.ready.then(ready=>{if(this.#wait===w&&!w.abandoned){w.ready=ready;this.#signal(w);}});
    return Object.freeze({ok:true,token:w.token,wake});
  }
  retire(token){
    if(!this.#owns(token)||this.#wait.retired)return false;
    const w=this.#wait;w.retired=true;
    if(w.abandoned)this.#clear();else this.#signal(w);return true;
  }
  abandon(token){
    if(!this.#owns(token)||this.#wait.abandoned||!this.#broker.cancel(token))return false;
    const w=this.#wait;w.abandoned=true;w.notify(false);
    if(w.retired)this.#clear();return true;
  }
  get wakeToken(){
    const w=this.#wait;return w&&w.retired&&w.ready&&!w.abandoned?w.token:null;
  }
  dispatch(token){
    if(!this.#owns(token)||this.#wait.abandoned)return Object.freeze({state:"stale"});
    if(this.wakeToken!==token)return Object.freeze({state:"waiting"});
    const w=this.#wait;if(!this.#broker.release(token))throw Error("held read invariant");
    this.#clear();return Object.freeze({state:"ready",result:w.result});
  }
  revoke(){
    if(this.#retirement)return this.#retirement;
    this.#revoked=true;let carrier=Promise.resolve();
    if(this.#wait){
      const w=this.#wait;w.abandoned=true;w.notify(false);
      if(w.retired)this.#clear();else carrier=new Promise(r=>this.#carrierResolve=r);
    }
    this.#retirement=Promise.all([carrier,this.#broker.revoke()]).then(([,result])=>result);
    return this.#retirement;
  }
}

// Persistent stream lease, fresh per-next identity. A ready promise merely
// notifies; only exact retired operation dispatch consumes input.
export class StdinStreamContinuation {
  #broker; #stream=null; #wait=null; #revoked=false; #retirement=null; #carrierResolve=null;
  constructor(source,recordLimit=65536,chunkLimit=65536){this.#broker=new StdinDescriptorBroker(source,recordLimit,chunkLimit);}
  #error(code){return Object.freeze({ok:false,code});}
  #owns(op){return this.#wait!==null&&this.#wait.op===op&&!this.#wait.dispatched;}
  #clear(){this.#wait=null;this.#carrierResolve?.();this.#carrierResolve=null;}
  #signal(w){if(this.#wait===w&&!w.abandoned&&!w.dispatched&&w.retired&&w.ready)w.notify(true);}
  open(){
    if(this.#revoked)return this.#error("REVOKED");
    if(this.#wait)return this.#error("READ_BUSY");
    const claim=this.#broker.claim("stream");if(claim.ok)this.#stream=claim.token;return claim;
  }
  // Explicit non-consuming select admission. JS next already holds readiness.
  reserveNext(stream){return this.#admit(stream,true);}
  next(stream){return this.#admit(stream,false);}
  // Single descriptor broker for both modes. One-shot lease is private to demand.
  beginRead(){return this.#admitRead(false);}
  reserveRead(){return this.#admitRead(true);}
  #admitRead(selected){
    if(this.#revoked)return this.#error("REVOKED");
    if(this.#wait)return this.#error("READ_BUSY");
    if(this.#stream!==null)return this.#error("CONSUMER_BUSY");
    const claim=this.#broker.claim("read");if(!claim.ok)return claim;
    const result=this.#hold(claim.token,selected,true);
    if(!result.ok)this.#broker.cancel(claim.token);
    return result;
  }
  #admit(stream,selected){
    if(this.#stream===null||this.#stream!==stream)return this.#error("STALE_LEASE");
    if(this.#wait)return this.#error("READ_BUSY");
    return this.#hold(stream,selected,false);
  }
  #hold(stream,selected,oneShot){
    const held=this.#broker.reserve(stream);if(!held.ok)return held;
    let notify;const wake=new Promise(r=>notify=r),op=Object.freeze(Object.create(null));
    const w={op,stream,result:held.result,notify,ready:false,retired:false,abandoned:false,dispatched:false,selected,oneShot};
    this.#wait=w;
    held.ready.then(ready=>{if(this.#wait===w&&!w.abandoned){w.ready=ready;this.#signal(w);}});
    return Object.freeze({ok:true,token:op,wake});
  }
  retire(op){
    if(!this.#owns(op)||this.#wait.retired)return false;
    const w=this.#wait;w.retired=true;if(w.abandoned)this.#clear();else this.#signal(w);return true;
  }
  get wakeToken(){
    const w=this.#wait;return w&&w.retired&&w.ready&&!w.abandoned&&!w.dispatched?w.op:null;
  }
  dispatch(op){
    if(!this.#owns(op)||this.#wait.abandoned)return Object.freeze({state:"stale"});
    if(this.wakeToken!==op)return Object.freeze({state:"waiting"});
    const w=this.#wait;
    if(!this.#broker.release(w.stream))throw Error("held stream invariant");
    w.dispatched=true;
    if(w.oneShot){this.#clear();return Object.freeze({state:"ready",result:w.result});}
    // release settles the held result synchronously. Keep the slot until its
    // microtask classifies terminal outcome; close/revoke may clear it first.
    const result=w.result.then(value=>{
      if(this.#wait===w){
        if(!value.ok||value.value===null)this.#stream=null;
        this.#clear();
      }
      return value;
    });
    return Object.freeze({state:"ready",result});
  }
  // Trusted owner turn. No await, guest callback or projection between
  // preflight, winner consumption and losing arm abandonment.
  // Trusted owner-lane immutable arm records; no await or guest callback.
  static commitMany(arms,winner){
    const stale=()=>Object.freeze({state:"stale"});
    if(!Array.isArray(arms)||arms.length<2||arms.length>64||!Number.isInteger(winner)||winner<0||winner>=arms.length)return stale();
    // Snapshot arm identity before dispatch; trusted callers supply plain data.
    const entries=[];
    for(const a of arms){
      const g=a?.gate,op=a?.token;
      if(!(g instanceof StdinStreamContinuation)||!g.#owns(op)||!g.#wait.selected||g.#wait.abandoned||entries.some(e=>e.gate===g))return stale();
      entries.push({gate:g,token:op});
    }
    const w=entries[winner];if(w.gate.wakeToken!==w.token)return Object.freeze({state:"waiting"});
    const result=w.gate.dispatch(w.token);
    for(let i=0;i<entries.length;i++)if(i!==winner&&!entries[i].gate.abandon(entries[i].token))throw Error("serialized selection invariant");
    return result;
  }
  static commitPair(winner,w,loser,l){
    return this.commitMany([{gate:winner,token:w},{gate:loser,token:l}],0);
  }
  // Abandon a losing select arm, not the stream lease.
  abandon(op){
    if(!this.#owns(op)||this.#wait.abandoned)return false;
    const w=this.#wait;
    if(!(w.oneShot?this.#broker.cancel(w.stream):this.#broker.cancelPending(w.stream)))return false;
    w.abandoned=true;w.notify(false);if(w.retired)this.#clear();return true;
  }
  close(stream){
    if(this.#stream===null||this.#stream!==stream)return false;
    // A terminal release may have already ended the underlying lease.
    if(!this.#broker.cancel(stream)&&!this.#wait?.dispatched)return false;
    this.#stream=null;
    if(this.#wait){const w=this.#wait;w.abandoned=true;w.notify(false);if(w.retired)this.#clear();}
    return true;
  }
  revoke(){
    if(this.#retirement)return this.#retirement;
    this.#revoked=true;this.#stream=null;let carrier=Promise.resolve();
    if(this.#wait){
      const w=this.#wait;w.abandoned=true;w.notify(false);
      if(w.retired)this.#clear();else carrier=new Promise(r=>this.#carrierResolve=r);
    }
    this.#retirement=Promise.all([carrier,this.#broker.revoke()]).then(([,result])=>result);
    return this.#retirement;
  }
}
