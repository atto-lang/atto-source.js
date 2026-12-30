import {SelectArbiter} from './select-runtime.mjs';
import {SelectableI64Channel} from './selectable-i64-channel.mjs';
import {ReadyPolicyState} from './ready-policy-state-v1.mjs';
import {PolicyTimer} from './policy-timer-v1.mjs';

// Trusted owner-driven, single-isolate read-only profile. No guest lowering,
// cross-worker authority, immediate probes, or combination-event support.
// Each instance owns one activation; each arm owns independent policy state.
export class PolicyReadSelector {
  #arms; #clock; #timer; #generation; #serial=0; #round=null;
  #last=null; #busy=false; #closed=false; #cursor=0;

  constructor(arms,{clock,generation=1,schedule,clear}={}) {
    if (!Array.isArray(arms)||arms.length<1||arms.length>64)
      throw new RangeError('policy select arm count');
    if (typeof clock!=='function'||!Number.isSafeInteger(generation)||generation<1)
      throw new TypeError('trusted clock and generation required');
    const sources=new Set();
    this.#arms=[];
    for(let i=0;i<arms.length;i++){
      const item=arms[i];
      if(!item||!(item.channel instanceof SelectableI64Channel)||sources.has(item.channel))
        throw new TypeError('distinct trusted read channels required');
      sources.add(item.channel);
      this.#arms.push({channel:item.channel,policy:new ReadyPolicyState(item.config,item.capacity),retired:false,index:i});
    }
    this.#clock=clock;this.#generation=generation;
    this.#timer=new PolicyTimer({clock:()=>this.#now(),schedule,clear});
  }
  #now(){
    const t=this.#clock();
    if(typeof t!=='bigint'||t<0n||t>9223372036854775807n||(this.#last!==null&&t<this.#last))
      throw new RangeError('invalid or backward policy clock');
    this.#last=t;return t;
  }
  #enter(){
    if(this.#busy)throw new Error('policy selector owner reentry');
    this.#busy=true;
  }
  #retire(round){
    // Invalidate callback authority before revoking readiness/timers.
    if(this.#round===round)this.#round=null;
    try{this.#timer.cancel();}finally{round.arbiter.cancel();}
    round.arbiter.throwIfCleanupFailed();
  }
  get dirty(){return this.#round?.dirty??false;}
  get waiting(){return this.#round!==null;}

  begin(){
    if(this.#closed||this.#round)throw new Error('policy selector not available');
    this.#enter();let round=null;
    try{
      const now=this.#now(),live=[];
      for(const arm of this.#arms){
        if(arm.retired)continue;
        const d=arm.policy.next_eligible(now);
        if(d.kind==='invalid'||d.kind==='out_of_range')throw new RangeError('policy deadline '+d.kind);
        if(d.kind!=='exhausted')live.push(arm);
      }
      if(!live.length)return false;
      if(this.#serial===Number.MAX_SAFE_INTEGER)throw new RangeError('registration identity exhausted');
      round={arbiter:new SelectArbiter(this.#arms.length),cases:[],dirty:true,id:++this.#serial};
      this.#round=round;
      for(const arm of live){
        const reg=round.arbiter.registerCase(arm.index);
        const cell=arm.channel.createReadCell(),batch=arm.channel.createNotificationBatch();
        const sub=arm.channel.subscribeReadable(()=>{if(this.#round===round)round.dirty=true;});
        reg.arm(()=>sub.close());
        round.cases.push({arm,reg,cell,batch,sub});
      }
      return true;
    }catch(error){if(round)this.#retire(round);throw error;}
    finally{this.#busy=false;}
  }
  // Null = no winner. Only this explicit owner call can consume a value.
  // A timer/producer notification only sets dirty; owner must pump again.
  pump(){
    const round=this.#round;if(!round)throw new Error('no active policy round');
    this.#enter();
    try{
      this.#timer.cancel();round.dirty=false;
      const now=this.#now(),predictions=new Map();
      let earliest=null,live=0;
      for(const c of round.cases){
        const d=c.arm.policy.next_eligible(now);predictions.set(c,d);
        if(d.kind==='invalid'||d.kind==='out_of_range')throw new RangeError('policy deadline '+d.kind);
        if(d.kind==='exhausted')continue;
        live++;
        if(d.kind==='future'&&(earliest===null||d.tick<earliest))earliest=d.tick;
      }
      if(!live){this.#retire(round);return {kind:'exhausted'};}
      const n=this.#arms.length;
      for(let offset=0;offset<n;offset++){
        const index=(this.#cursor+offset)%n;
        const c=round.cases.find(x=>x.arm.index===index);
        if(!c||predictions.get(c).kind!=='ready')continue;
        const {arm}=c;
        // Channel commit captures notifications but executes no guest or
        // external callbacks. Same timestamp and exclusive policy ownership
        // make the following charge infallible after a successful read.
        const won=c.reg.tryWin(()=>{
          if(arm.policy.probe(now)!=='eligible')return false;
          if(!arm.channel.tryCommitRead(c.sub,c.cell,c.batch))return false;
          if(!arm.policy.try_commit(now,true))throw new Error('policy commit invariant');
          return true;
        });
        if(!won)continue;
        this.#round=null;
        this.#cursor=(index+1)%n;
        if(c.cell.eof)arm.retired=true;
        c.batch.dispatch();
        round.arbiter.throwIfCleanupFailed();
        return c.cell.eof?{kind:'eof',index}:{kind:'value',index,value:c.cell.value};
      }
      if(earliest!==null)this.#timer.arm({generation:this.#generation,registration:round.id,version:1,deadline:earliest},
        ()=>{if(this.#round===round)round.dirty=true;});
      return null;
    }catch(error){this.#retire(round);throw error;}
    finally{this.#busy=false;}
  }
  cancel(){
    if(this.#busy)throw new Error('policy selector owner reentry');
    if(!this.#round)return false;
    this.#enter();
    try{this.#retire(this.#round);return true;}finally{this.#busy=false;}
  }
  close(){
    if(this.#busy)throw new Error('policy selector owner reentry');
    if(this.#closed)return false;
    this.#closed=true;
    try{this.cancel();}finally{this.#timer.close();}
    return true;
  }
}
