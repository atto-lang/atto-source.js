import {SelectableI64Channel} from './selectable-i64-channel.mjs';
import {ReadyPolicyState} from './ready-policy-state-v1.mjs';

// One trusted, owner-driven combination arm. The policy belongs to the
// activation, not to each endpoint. No suspend, external cancel or guest lowering.
export class PolicyCombinationProbe {
  #channels; #quorum; #policy; #last=null; #busy=false;
  constructor(channels,mode,quorum,config,capacity){
    if(!Array.isArray(channels)||channels.length<2||channels.length>64)
      throw new RangeError('invalid combination arity');
    if(mode==='all'&&quorum===undefined)quorum=channels.length;
    else if(mode==='any'&&quorum===undefined)quorum=1;
    else if(mode!=='quorum'||!Number.isSafeInteger(quorum)||quorum<1||quorum>channels.length)
      throw new RangeError('invalid combination policy');
    this.#channels=[];
    const seen=new Set();
    for(let i=0;i<channels.length;i++){
      const d=Object.getOwnPropertyDescriptor(channels,i);
      if(!d||!Object.hasOwn(d,'value')||!(d.value instanceof SelectableI64Channel)||seen.has(d.value))
        throw new TypeError('distinct trusted read channels required');
      seen.add(d.value);this.#channels.push(d.value);
    }
    this.#quorum=quorum;
    this.#policy=new ReadyPolicyState(config,capacity);
  }
  tryRead(now){
    if(this.#busy)throw new Error('combination owner reentry');
    if(typeof now!=='bigint'||now<0n||now>9223372036854775807n||(this.#last!==null&&now<this.#last))
      throw new RangeError('invalid or backward policy clock');
    this.#busy=true;this.#last=now;
    try{
      const d=this.#policy.next_eligible(now);
      if(d.kind==='invalid'||d.kind==='out_of_range')throw new RangeError('policy deadline '+d.kind);
      if(d.kind==='exhausted')return {kind:'exhausted',values:[]};
      if(d.kind==='future')return {kind:'miss',values:[],nextTick:d.tick};
      const r=SelectableI64Channel.tryReadCombinationDeferred(this.#channels,this.#quorum);
      if(r.kind!=='value')return r;
      // Private policy, same tick, no external callbacks between consume and charge.
      if(!this.#policy.try_commit(now,true))throw new Error('combination policy invariant');
      r.publish();
      return {kind:'value',values:r.values};
    }finally{this.#busy=false;}
  }
}
