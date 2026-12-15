import {normalizeSelectFailure} from './select-failure.mjs';

const SUBSCRIPTIONS = new WeakMap();
const RESULT_CELLS = new WeakMap();

const I64_MIN=-(1n<<63n);
const I64_MAX=(1n<<63n)-1n;

class ResultCell {
  constructor() {
    RESULT_CELLS.set(this,{status:'pending',value:0n,error:null});
    // No external setter or overridden reset can execute during commit.
    Object.freeze(this);
  }
  get status(){return RESULT_CELLS.get(this).status;}
  get value(){return RESULT_CELLS.get(this).value;}
  get error(){return RESULT_CELLS.get(this).error;}
  reset(){resetCell(RESULT_CELLS.get(this));}
}
function resetCell(state){state.status='pending';state.value=0n;state.error=null;}
Object.freeze(ResultCell.prototype);

class Subscription {
  constructor(owner,index,id){this.owner=owner;this.index=index;this.id=id;}
  get active(){return this.owner._matches(this);}
  close(){return this.owner._close(this);}
}

function issueSubscription(owner,index,id) {
  const sub = new Subscription(owner,index,id);
  SUBSCRIPTIONS.set(sub,{owner,index,id});
  return Object.freeze(sub);
}

export class SelectableI64Future {
  #status='pending';
  #value=0n;
  #error=null;
  #waiters;
  #nextId=1;
  #notificationFailure=null;

  constructor(options={}){
    if(options===null || typeof options!=='object' || Array.isArray(options))
      throw new TypeError('future options must be a plain data record');
    const proto=Object.getPrototypeOf(options);
    if(proto!==Object.prototype && proto!==null)
      throw new TypeError('future options must be a plain data record');
    const keys=Reflect.ownKeys(options);
    if(keys.some(key=>key!=='maxWaiters'))
      throw new TypeError('unknown future option');
    const descriptor=Object.getOwnPropertyDescriptor(options,'maxWaiters');
    if(descriptor && (!Object.hasOwn(descriptor,'value') || !descriptor.enumerable))
      throw new TypeError('future options require own data fields');
    const maxWaiters=descriptor?.value===undefined?64:descriptor.value;
    if(!Number.isSafeInteger(maxWaiters)||maxWaiters<1||maxWaiters>4096)
      throw new RangeError('future maxWaiters must be in 1..4096');
    this.#waiters=Array.from({length:maxWaiters},
      ()=>({id:0,active:false,notify:null}));
  }

  get status(){return this.#status;}
  get notificationFailure(){return this.#notificationFailure;}
  get pendingWaiters(){return this.#waiters.reduce((n,w)=>n+(w.active?1:0),0);}

  createResultCell(){return new ResultCell();}

  subscribeReady(notify){
    if(typeof notify!=='function')throw new TypeError('future callback required');
    const index=this.#waiters.findIndex(w=>!w.active);
    if(index<0)throw new Error('future waiter capacity exhausted');
    if(this.#nextId>=Number.MAX_SAFE_INTEGER)
      throw new Error('future waiter identity exhausted');
    const sub=issueSubscription(this,index,this.#nextId++);
    const waiter=this.#waiters[index];
    waiter.id=sub.id;waiter.active=true;waiter.notify=this.#status==='pending'?notify:null;
    if(this.#status!=='pending'){
      try{notify(sub);}catch(e){sub.close();throw e;}
    }
    return sub;
  }

  tryCommit(sub,cell){
    const state=RESULT_CELLS.get(cell);
    if(!state)
      throw new TypeError('result cell must come from this runtime');
    resetCell(state);
    if(!this.#matches(sub)||this.#status==='pending')return false;
    this.#closeSlot(this.#waiters[SUBSCRIPTIONS.get(sub).index]);
    state.status=this.#status;
    state.value=this.#value;
    state.error=this.#error;
    return true;
  }

  resolve(value){
    if(typeof value!=='bigint'||value<I64_MIN||value>I64_MAX)
      throw new TypeError('future value must be signed i64 BigInt');
    return this.#complete('value',value,null);
  }

  fail(error){
    const e=normalizeSelectFailure(error);
    return this.#complete('failed',0n,e);
  }

  cancel(){return this.#complete('cancelled',0n,null);}

  _matches(sub){return this.#matches(sub);}

  #matches(sub){
    const identity=SUBSCRIPTIONS.get(sub);
    if(!identity || identity.owner!==this)return false;
    const waiter=this.#waiters[identity.index];
    return waiter.active&&waiter.id===identity.id;
  }

  _close(sub){
    if(!this.#matches(sub))return false;
    this.#closeSlot(this.#waiters[SUBSCRIPTIONS.get(sub).index]);
    return true;
  }

  #complete(status,value,error){
    if(this.#status!=='pending')return false;
    const notices=[];
    for(let i=0;i<this.#waiters.length;i++){
      const w=this.#waiters[i];
      if(w.active&&w.notify!==null)
        notices.push([w.notify,issueSubscription(this,i,w.id)]);
    }
    // Finish the snapshot before dropping stored callback ownership.
    for(const w of this.#waiters)w.notify=null;
    this.#status=status;this.#value=value;this.#error=error;
    let first=null;
    for(const [notify,sub] of notices){
      try{notify(sub);}catch(e){first??=normalizeSelectFailure(e);}
    }
    this.#notificationFailure??=first;
    return true;
  }

  #closeSlot(waiter){waiter.active=false;waiter.notify=null;}
}
