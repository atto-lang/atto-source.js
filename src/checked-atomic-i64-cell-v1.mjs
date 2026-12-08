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
  static is_lock_free(){return Atomics.isLockFree(8);}
}
