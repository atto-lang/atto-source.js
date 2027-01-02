// Trusted host experiment for one serial counter incarnation. The supervisor
// holds the control capability. Only the actor endpoint accepts guest amounts.
import {createCounter} from './reversible-counter-host.mjs';

export function supervisedCounter(kernel, limit=1024) {
  if(!Number.isSafeInteger(limit) || limit<1 || limit>65536)
    throw new RangeError('invalid history bound');
  const live=createCounter(kernel,1);
  const history=new BigInt64Array(limit);
  let length=0, ticket=null, busy=false, closed=false;

  function exclusive(fn) {
    if(busy || closed) throw Error('unavailable');
    busy=true;
    try { return fn(); } finally { busy=false; }
  }
  const actor=Object.freeze({
    deliver(amount) {
      return exclusive(()=>{
        if(typeof amount!=='bigint' || BigInt.asIntN(64,amount)!==amount)
          throw new RangeError('invalid amount');
        if(length===limit) throw Error('history full');
        live.send(amount);
        ticket=null;
        try {
          if(!live.dispatch()) throw Error('missing delivery');
        } catch(error) {
          closed=true;
          history.fill(0n);
          throw error;
        }
        history[length++]=amount;
      });
    }
  });
  const supervisor=Object.freeze({
    inspect() {
      return exclusive(()=>Object.freeze({...live.snapshot(),historyBytes:history.byteLength}));
    },
    checkpoint() {
      return exclusive(()=>{
        const current=live.snapshot();
        if(current.stopped || current.queued || current.delivered!==length)
          throw Error('unstable checkpoint');
        // Object identity binds the token to this kernel, actor and generation.
        ticket=Object.freeze({delivered:length,value:current.value});
        return ticket;
      });
    },
    recover(token) {
      return exclusive(()=>{
        if(ticket===null || token!==ticket) throw Error('stale or foreign checkpoint');
        ticket=null;
        const branch=live.forkRecovery();
        try {
          for(let i=length;i>0;i--) {
            branch.send(history[i-1]);
            if(!branch.dispatch()) throw Error('incomplete history');
          }
          const result=branch.snapshot();
          if(result.remaining!==0 || result.delivered!==length || result.value!==1n)
            throw Error('recovery mismatch');
          return Object.freeze({recovered:result.value,steps:result.delivered});
        } finally {
          if(!branch.snapshot().stopped) branch.cancel();
        }
      });
    },
    close() {
      return exclusive(()=>{
        closed=true;
        ticket=null;
        history.fill(0n);
        live.cancel();
      });
    }
  });
  return Object.freeze({actor,supervisor});
}
