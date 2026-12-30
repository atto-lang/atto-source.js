// Trusted single owner-lane host integration. All notifications and mutations
// must pass through this object; no shared raw cell escapes. Not a cross-worker
// or guest ABI. Worker messages need separate authenticated routing.
import {CheckedAtomicI64Cell} from './checked-atomic-i64-cell-v1.mjs';
const validI64=x=>typeof x==="bigint"&&x>=-(1n<<63n)&&x<1n<<63n;
export function createAtomicWaitArbiter(loop,{initial=0n,maxWaiters=64,generationLimit=Number.MAX_SAFE_INTEGER}={}){
  if(!validI64(initial)||!Number.isSafeInteger(maxWaiters)||maxWaiters<1||maxWaiters>4096||
     !Number.isSafeInteger(generationLimit)||generationLimit<1)throw new RangeError("invalid atomic wait configuration");
  const cell=new CheckedAtomicI64Cell(new SharedArrayBuffer(8));cell.store(initial);
  const active=new Map();let generation=0,closed=false;
  function settle(entry,outcome){
    if(active.get(entry.id)!==entry)return false;
    // Single owner-lane linearization: claim before any scheduler operation.
    active.delete(entry.id);
    if(entry.timer!==null){clearTimeout(entry.timer);entry.timer=null;}
    try{
      // Completion only queues a synchronous quantum; it does not run guest code.
      // An owner may independently retire before dispatch, dropping that quantum.
      entry.admitted=loop.complete(entry.ticket,outcome);
      return true;
    }finally{entry.lease.close();}
  }
  function arm(entry){
    const remaining=entry.deadline-performance.now();
    if(remaining<=0){settle(entry,"timeout");return;}
    entry.timer=setTimeout(()=>{
      entry.timer=null;
      if(active.get(entry.id)===entry)arm(entry);
    },Math.ceil(remaining));
  }
  return Object.freeze({
    load:()=>cell.load(),
    store(next){if(closed)throw Error("arbiter closed");cell.store(next);},
    fetch_add(delta){if(closed)throw Error("arbiter closed");return cell.fetch_add(delta);},
    fetch_sub(delta){if(closed)throw Error("arbiter closed");return cell.fetch_sub(delta);},
    wait_async(owner,epoch,expected,timeout_ms,resume){
      if(!validI64(expected)||!Number.isInteger(timeout_ms)||timeout_ms<0||timeout_ms>60000||typeof resume!=="function")
        throw new RangeError("invalid wait admission");
      if(closed||active.size>=maxWaiters||generation===generationLimit)return null;
      const lease=loop.retainOwner(owner,epoch);
      if(lease===null)return null;
      let ticket;
      try{ticket=loop.beginSuspension(owner,epoch,resume);}
      catch(e){lease.close();throw e;}
      if(ticket===null){lease.close();return null;}
      const entry={id:++generation,lease,ticket,timer:null,deadline:performance.now()+timeout_ms,admitted:false};
      active.set(entry.id,entry);
      const handle=Object.freeze({generation:entry.id,cancel:()=>settle(entry,"cancelled")});
      // No await, guest callback, or host notification between load and registration.
      // A mismatch takes priority over timeout on initial admission.
      if(cell.load()!==expected)settle(entry,"mismatch");
      else if(timeout_ms===0)settle(entry,"timeout");
      else arm(entry);
      return handle;
    },
    notify_all(){
      if(closed)return 0;
      let n=0;
      // All matching entries are claimed in this owner-lane turn.
      for(const entry of active.values())if(settle(entry,"notified"))n++;
      return n;
    },
    close(){
      if(closed)return false;
      closed=true;
      for(const entry of active.values())settle(entry,"cancelled");
      return true;
    },
    get stats(){return Object.freeze({active:active.size,generation,closed});}
  });
}
