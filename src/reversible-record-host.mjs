// Serialized host adapter. The trusted loader binds verified static exports
// for this layout. No module, event journal or state arrives through DATA.
import {Mailbox} from './actor-adt-mailbox-v1.mjs';
import {encode} from './actor-adt-data-wire-v1.mjs';
import {flattenLayout,expandSteps} from './rir2-layout.mjs';
import {lowerOwnedRegion} from './rir2-core.mjs';

export function createRecord(root,steps,{forward,inverse},{capacity=32,historyCapacity=256}={}) {
  if(typeof forward!=='function'||typeof inverse!=='function') throw Error('invalid module');
  for(const n of [capacity,historyCapacity])
    if(!Number.isSafeInteger(n)||n<1||n>4096) throw RangeError('capacity');
  const {slots,paths}=flattenLayout(root);
  const mail=slots.find(s=>s.name===paths.get('mail'));
  if(!mail||mail.type!=='mod64'||mail.mutable||mail.value!==0n)
    throw Error('immutable zero mod64 mail required');
  const {initial}=lowerOwnedRegion(slots,expandSteps(paths,steps));
  const same=(a,b)=>a.length===b.length && a.every((x,i)=>x===b[i]);

  // A branch owns an immutable copy of the committed input prefix.
  // Each retained event costs one signed 64-bit word, excluding host overhead.
  function lane(start,history,live) {
    const box=new Mailbox(capacity,capacity*15);
    let state=start.slice(), delivered=0, busy=false, stopped=false, failure=null;
    const remaining=()=>live ? null : history.length-delivered;
    function ready() {
      if(busy) throw Error('busy');
      if(stopped) throw Error('stopped');
    }
    function send(amount) {
      ready();
      const queued=box.stats().queued;
      if(delivered+queued>=history.length) throw Error('history exhausted');
      if(!live && amount!==history[remaining()-queued-1]) throw Error('replay mismatch');
      const ticket=box.reserve(encode({kind:'ok',value:amount}));
      box.commit(ticket);
    }
    function transition(step,before,amount) {
      const scratch=before.slice();
      const payload=BigInt.asUintN(64,amount);
      scratch[mail.id]=payload;
      if(step(scratch)!==undefined) throw Error('unexpected result');
      // Never publish a buffer retained by a host module.
      const after=new BigUint64Array(scratch);
      for(const slot of slots) {
        if(slot.mutable) continue;
        if(after[slot.id]!== (slot===mail ? payload : before[slot.id]))
          throw Error('modified immutable slot');
      }
      after[mail.id]=0n;
      return after;
    }
    function dispatch() {
      ready();
      const item=box.receive();
      if(item===undefined) return false;
      busy=true;
      try {
        if(!live && item.value!==history[remaining()-1]) throw Error('replay mismatch');
        const next=transition(live?forward:inverse,state,item.value);
        if(!live) {
          if(!same(transition(forward,next,item.value),state)) throw Error('inverse mismatch');
          if(remaining()===1 && !same(next,initial)) throw Error('origin mismatch');
        }
        if(live) history[delivered]=item.value;
        state=next;
        delivered++;
        return true;
      } catch(error) {
        stopped=true;
        failure=Object.freeze({kind:'panic',delivered,discarded:box.abort()});
        throw error;
      } finally { busy=false; }
    }
    function forkRecovery() {
      ready();
      if(!live || box.stats().queued) throw Error('no stable live checkpoint');
      return lane(state,history.slice(0,delivered),false);
    }
    function snapshot() {
      const fields=Object.create(null);
      for(const [path,name] of paths) {
        const slot=slots.find(s=>s.name===name);
        if(slot!==mail) fields[path]=state[slot.id];
      }
      return Object.freeze({fields:Object.freeze(fields),delivered,remaining:remaining(),
        stopped,failure,...box.stats()});
    }
    return Object.freeze({send,dispatch,snapshot,forkRecovery,
      rollback() {
        const branch=forkRecovery();
        busy=true;
        try {
          for(let i=delivered-1;i>=0;i--) {
            branch.send(history[i]);
            branch.dispatch();
          }
          return branch.snapshot();
        } finally { busy=false; }
      },
      cancel() {
        ready();
        stopped=true;
        return box.abort();
      }
    });
  }
  return lane(initial,new BigInt64Array(historyCapacity),true);
}
