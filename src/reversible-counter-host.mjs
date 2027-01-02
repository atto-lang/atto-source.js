// Trusted host for the two-slot counter profile. Bind verified static module
// exports once. No caller-supplied code is accepted through mailbox messages.
import {Mailbox} from './actor-adt-mailbox-v1.mjs';
import {encode} from './actor-adt-data-wire-v1.mjs';

export function createCounter({forward,inverse},capacity=32) {
  if(typeof forward!=='function'||typeof inverse!=='function') throw Error('invalid module');
  function lane(start,remaining) {
    const box=new Mailbox(capacity,capacity*15);
    const scratch=new BigUint64Array(2);
    const live=remaining===null;
    const step=live?forward:inverse;
    let value=start, delivered=0, busy=false, stopped=false, failure=null;
    function ready() {
      if(busy) throw Error('busy');
      if(stopped) throw Error('stopped');
    }
    return Object.freeze({
      send(amount) {
        ready();
        if(!live && box.stats().queued>=remaining) throw Error('history exhausted');
        const ticket=box.reserve(encode({kind:'ok',value:amount}));
        box.commit(ticket);
      },
      dispatch() {
        ready();
        if(delivered===Number.MAX_SAFE_INTEGER) throw Error('version exhausted');
        const item=box.receive();
        if(item===undefined) return false;
        busy=true;
        try {
          scratch[0]=value;
          scratch[1]=item.value;
          step(scratch);
          if(scratch[1]!==BigInt.asUintN(64,item.value)) throw Error('modified mail');
          value=scratch[0];
          delivered++;
          if(!live) remaining--;
          return true;
        } catch(error) {
          stopped=true;
          failure=Object.freeze({kind:'panic',delivered,discarded:box.abort()});
          throw error;
        } finally { busy=false; }
      },
      snapshot() {
        return {value:BigInt.asIntN(64,value),delivered,remaining,stopped,failure,...box.stats()};
      },
      forkRecovery() {
        ready();
        if(!live || box.stats().queued) throw Error('no stable live checkpoint');
        return lane(value,delivered);
      },
      cancel() {
        ready();
        stopped=true;
        return box.abort();
      }
    });
  }
  return lane(1n,null);
}
