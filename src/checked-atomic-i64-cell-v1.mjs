// Internal trusted-host candidate, not guest lowering or actor memory authority.
// All admitted orders are strengthened to JS sequential consistency.
const MIN=-(1n<<63n),MAX=(1n<<63n)-1n;
const LOAD=[0,1,4],STORE=[0,2,4],RMW=[0,1,2,3,4];
const FAIL=[[0],[0,1],[0],[0,1],[0,1,4]];
function order(o,allowed){if(!allowed.includes(o))throw new RangeError("invalid memory order");}
function i64(v){if(typeof v!=="bigint"||v<MIN||v>MAX)throw new RangeError("expected signed i64");return v;}
export class CheckedAtomicI64Cell {
  #view;
  // Caller must establish authorized sharing and keep the fixed backing alive.
  // Neither raw buffers nor this attachment operation may be exposed to guests.
  constructor(buffer){
    if(!(buffer instanceof SharedArrayBuffer)||buffer.growable||buffer.byteLength!==8)
      throw new TypeError("expected fixed eight-byte SharedArrayBuffer");
    this.#view=new BigInt64Array(buffer);
  }
  load(o=4){order(o,LOAD);return Atomics.load(this.#view,0);}
  store(v,o=4){order(o,STORE);Atomics.store(this.#view,0,i64(v));}
  swap(v,o=4){order(o,RMW);return Atomics.exchange(this.#view,0,i64(v));}
  compare_exchange(expected,desired,success=4,failure=4){
    order(success,RMW);order(failure,FAIL[success]);
    i64(expected);i64(desired);
    const observed=Atomics.compareExchange(this.#view,0,expected,desired);
    return {exchanged:observed===expected,observed};
  }
  #checked(delta,o,subtract){
    order(o,RMW);i64(delta);
    for(;;){
      const old=Atomics.load(this.#view,0);
      const next=i64(subtract?old-delta:old+delta);
      if(Atomics.compareExchange(this.#view,0,old,next)===old)return old;
    }
  }
  fetch_add(delta,o=4){return this.#checked(delta,o,false);}
  fetch_sub(delta,o=4){return this.#checked(delta,o,true);}
  fetch_and(v,o=4){order(o,RMW);return Atomics.and(this.#view,0,i64(v));}
  fetch_or(v,o=4){order(o,RMW);return Atomics.or(this.#view,0,i64(v));}
  fetch_xor(v,o=4){order(o,RMW);return Atomics.xor(this.#view,0,i64(v));}
  // Trusted host only. The slot retains the backing; no guest pointer or wait authority.
  create_wait_slot(generation_limit=Number.MAX_SAFE_INTEGER){
    return new AtomicWaitSlot(this.#view,generation_limit);
  }
  notify_all(){return Atomics.notify(this.#view,0);}
  static is_lock_free(){return Atomics.isLockFree(8);}
}

// Native waitAsync owns its registration until its promise settles. Cancellation
// wins logically at JS delivery/arbitration, but never pretends to unregister a
// native waiter. One finite native wait per generation; no polling/re-registration.
// A native notify may consume a cancelled registration; use notify_all, not notify_one.
// This is a host continuation adapter, not a proof of the Atto scheduler contract.
class AtomicWaitSlot {
  #view; #limit; #generation=0; #active=null;
  constructor(view,limit){
    if(typeof Atomics.waitAsync!=="function")throw new Error("native async wait unsupported");
    if(!Number.isSafeInteger(limit)||limit<1)throw new RangeError("invalid generation limit");
    this.#view=view;this.#limit=limit;
  }
  wait_async(expected,timeout_ms){
    i64(expected);
    if(!Number.isInteger(timeout_ms)||timeout_ms<0||timeout_ms>60000)
      throw new RangeError("finite timeout 0..60000 ms required");
    if(this.#active!==null)throw new Error("wait slot not physically retired");
    if(this.#generation===this.#limit)throw new Error("wait generation exhausted");
    // Atomics.waitAsync performs the atomic comparison and registration.
    // It can throw before admission; no generation is consumed on that failure.
    const registration=Atomics.waitAsync(this.#view,0,expected,timeout_ms);
    const generation=++this.#generation;
    let resolveOutcome,resolveRetired;
    const outcome=new Promise(r=>{resolveOutcome=r;});
    const retired=new Promise(r=>{resolveRetired=r;});
    const state={generation,settled:false};this.#active=state;
    const settle=kind=>{
      if(this.#active!==state||state.settled)return false;
      state.settled=true;resolveOutcome(kind);return true;
    };
    const finish=value=>{
      const kind=value==="not-equal"?"mismatch":value==="timed-out"?"timeout":value==="ok"?"notified":"host_error";
      settle(kind);
      // A native registration has now returned. A losing callback cannot retire
      // another generation; no application promise retains native authority.
      if(this.#active===state){this.#active=null;resolveRetired();}
    };
    if(registration.async)registration.value.then(finish,()=>finish("host_error"));
    else finish(registration.value);
    return Object.freeze({generation,outcome,retired,cancel:()=>settle("cancelled")});
  }
}
