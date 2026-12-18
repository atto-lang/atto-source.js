// Single-owner synchronous Wasm host lane; not guest code or shared-memory
// worker coordination. Physical quiescence must be established by trusted host.
export const CreditLane=Object.freeze({Shared:0,Private:1,Untrusted:2,Control:3});
export const CreditStatus=Object.freeze({Ok:'ok',Denied:'denied'});
const MAX=(1n<<64n)-1n;
export class ExecutionCreditBrokerV1 {
  #capacity; #maxEpoch; #used=0; #pending=false;
  #slots=Array.from({length:4},()=>({phase:0,epoch:0n}));
  #receipts=new WeakMap();
  constructor(capacity,maxEpoch=MAX){
    if(!Number.isInteger(capacity)||capacity<1||capacity>4)throw new RangeError('credit capacity');
    if(typeof maxEpoch!=='bigint'||maxEpoch<1n||maxEpoch>MAX)throw new RangeError('epoch bound');
    this.#capacity=capacity;this.#maxEpoch=maxEpoch;
  }
  snapshot(){return {used:this.#used,capacity:this.#capacity,controlPending:this.#pending};}
  setControlPending(pending){
    if(typeof pending!=='boolean')return CreditStatus.Denied;
    this.#pending=pending;return CreditStatus.Ok;
  }
  tryAcquire(lane){
    const denied={status:CreditStatus.Denied,lease:null};
    if(!Number.isInteger(lane)||lane<0||lane>3)return denied;
    const slot=this.#slots[lane];
    if(slot.phase!==0||this.#used>=this.#capacity||
       (lane!==CreditLane.Control&&this.#pending&&this.#capacity-this.#used===1)||
       slot.epoch===this.#maxEpoch)return denied;
    const record={lane,epoch:slot.epoch+1n};
    const lease=Object.freeze({lane,epoch:record.epoch});
    const result={status:CreditStatus.Ok,lease};
    this.#receipts.set(lease,record);
    slot.epoch=record.epoch;slot.phase=1;this.#used++;
    return result;
  }
  #authentic(lease){
    const r=this.#receipts.get(lease);
    if(!r)return null;
    const slot=this.#slots[r.lane];
    return slot.phase!==0&&slot.epoch===r.epoch?r:null;
  }
  cancel(lease){
    const r=this.#authentic(lease);
    if(!r||this.#slots[r.lane].phase!==1)return CreditStatus.Denied;
    this.#slots[r.lane].phase=2;return CreditStatus.Ok;
  }
  retire(lease,physicallyQuiescent){
    if(physicallyQuiescent!==true)return CreditStatus.Denied;
    const r=this.#authentic(lease);
    if(!r||this.#used===0)return CreditStatus.Denied;
    this.#slots[r.lane].phase=0;this.#used--;
    this.#receipts.delete(lease);return CreditStatus.Ok;
  }
}
