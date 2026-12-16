import {SelectableI64Channel} from './selectable-i64-channel.mjs';
import {PolicyCombinationProbe} from './policy-combination-probe-v1.mjs';
import {PolicyTimer} from './policy-timer-v1.mjs';
import {SelectContinuationFence} from './select-continuation-fence.mjs';

// Trusted single-isolate, owner-pumped suspended host profile. A round
// retains only advisory subscriptions; never retains partially read values.
// The actor owner must pump or cancel invalidated rounds during teardown.
export class PolicyCombinationWait {
  #channels; #quorum; #probe; #fence; #generation; #clock; #timer;
  #round=null; #busy=false; #closed=false; #serial=0; #last=null;
  constructor(channels,quorum,config,capacity,{clock,fence,schedule,clear}={}){
    if(!Array.isArray(channels)||channels.length<2||channels.length>64||
       !Number.isSafeInteger(quorum)||quorum<1||quorum>channels.length||
       typeof clock!=='function'||!(fence instanceof SelectContinuationFence)||fence.closed)
      throw new TypeError('trusted combination owner and fence required');
    this.#channels=[];
    const seen=new Set();
    for(let i=0;i<channels.length;i++){
      const d=Object.getOwnPropertyDescriptor(channels,i);
      if(!d||!Object.hasOwn(d,'value')||!(d.value instanceof SelectableI64Channel)||seen.has(d.value))
        throw new TypeError('distinct trusted channels required');
      seen.add(d.value);this.#channels.push(d.value);
    }
    this.#quorum=quorum;
    this.#probe=new PolicyCombinationProbe(this.#channels,'quorum',quorum,config,capacity);
    this.#fence=fence;this.#generation=fence.generation;this.#clock=clock;
    this.#timer=new PolicyTimer({clock:()=>this.#now(),schedule,clear});
  }
  #now(){
    const t=this.#clock();
    if(typeof t!=='bigint'||t<0n||t>9223372036854775807n||(this.#last!==null&&t<this.#last))
      throw new RangeError('invalid or backward combination clock');
    this.#last=t;return t;
  }
  #enter(){if(this.#busy)throw new Error('combination owner reentry');this.#busy=true;}
  #live(){return !this.#closed&&!this.#fence.closed&&this.#fence.generation===this.#generation;}
  #retire(r){
    if(this.#round===r)this.#round=null;
    try{this.#timer.cancel();}
    finally{
      r.ticket.close();
      for(const sub of r.subs)sub.close();
      r.subs.length=0;
    }
  }
  #signal(r){if(this.#round===r&&this.#live()&&r.ticket.active)r.dirty=true;}
  get waiting(){return this.#round!==null;}
  get dirty(){return this.#round!==null&&this.#live()&&this.#round.ticket.active&&this.#round.dirty;}
  begin(){
    this.#enter();
    let r=null;
    try{
      if(!this.#live()||this.#round)throw new Error('combination owner unavailable');
      if(this.#serial>=Number.MAX_SAFE_INTEGER)throw new RangeError('combination registration exhausted');
      r={id:++this.#serial,ticket:this.#fence.register(this.#generation),subs:[],dirty:true};
      this.#round=r;
      for(const channel of this.#channels)
        r.subs.push(channel.subscribeReadable(()=>this.#signal(r)));
      return true;
    }catch(error){if(r)this.#retire(r);throw error;}
    finally{this.#busy=false;}
  }
  pump(){
    this.#enter();
    const r=this.#round;
    let lease=null;
    try{
      if(!r)throw new Error('no active combination');
      if(!this.#live()||!(lease=this.#fence.tryClaim(r.ticket))){
        this.#retire(r);return {kind:'cancelled',values:[]};
      }
      this.#timer.cancel();r.dirty=false;
      const now=this.#now();
      // Closing the fence before commit cancels the round even if the owner
      // was already holding a lease. Advance cannot occur with a live lease.
      if(!this.#live()){this.#retire(r);return {kind:'cancelled',values:[]};}
      // Terminal exhaustion cannot be delayed by a rate timer. The trusted
      // single lane cannot change these snapshots until the probe returns.
      const possible=this.#channels.filter(c=>c.size!==0||!c.closed).length;
      if(possible<this.#quorum){
        this.#retire(r);return {kind:'exhausted',values:[]};
      }
      const outcome=this.#probe.tryRead(now);
      if(outcome.kind!=='miss'){
        this.#retire(r);return outcome;
      }
      // No commit: relinquish physical credit before reissuing a pending
      // ticket. This works even when the fence has exactly one slot.
      lease.close();lease=null;
      if(!this.#live()){this.#retire(r);return {kind:'cancelled',values:[]};}
      r.ticket=this.#fence.register(this.#generation);
      if(outcome.nextTick!==undefined)
        this.#timer.arm({generation:this.#generation,registration:r.id,version:1,deadline:outcome.nextTick},
          ()=>this.#signal(r));
      return outcome;
    }catch(error){if(r&&this.#round===r)this.#retire(r);throw error;}
    finally{if(lease)lease.close();this.#busy=false;}
  }
  cancel(){
    this.#enter();
    try{if(!this.#round)return false;this.#retire(this.#round);return true;}
    finally{this.#busy=false;}
  }
  close(){
    this.#enter();
    try{
      if(this.#closed)return false;
      this.#closed=true;
      try{if(this.#round)this.#retire(this.#round);}finally{this.#timer.close();}
      return true;
    }finally{this.#busy=false;}
  }
}
