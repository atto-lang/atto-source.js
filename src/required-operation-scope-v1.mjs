// Trusted single-isolate required-operation accounting; no guest/TaskScope integration.
// Cancellation closes admission and requests registered hooks exactly once.
// A request is not settlement or retirement. Unregistered leases remain live;
// a later hook observes cancellation immediately. Hook failures are counted
// without forging operation retirement. The launcher still owns termination.
export function createRequiredOperationScope(maxPending=64,failFast=false){
  if(typeof failFast!=="boolean")throw new TypeError("invalid failure policy");
  if(!Number.isSafeInteger(maxPending)||maxPending<1||maxPending>65536)throw new RangeError("invalid operation limit");
  let open=true,active=0,failures=0,firstFailure,resolveDrain;
  const drain=new Promise(resolve=>{resolveDrain=resolve;});
  let drained=false,cancelled=false,dispatchDepth=0;
  const live=new Set();
  // Brand live or retired receipts without retaining them after callers drop them.
  const issuedLeases=new WeakSet();
  function fault(error){if(failures===0)firstFailure=error;if(failures<Number.MAX_SAFE_INTEGER)failures++;}
  function checkDrain(){
    if(!open&&active===0&&dispatchDepth===0&&!drained){
      drained=true;
      resolveDrain(Object.freeze({failures,firstFailure}));
    }
  }
  function dispatch(f){
    dispatchDepth++;
    try{f();}finally{dispatchDepth--;checkDrain();}
  }
  function admit(parentActive){
    if(!parentActive||cancelled)throw Error("E_SCOPE_CLOSED");
    if(active===maxPending)throw Error("E_OPERATION_QUOTA");
    active++;
    let phase=0,hook=null,issued=false;
    function notify(){
      if(phase!==0||issued||hook===null)return;
      issued=true;const f=hook;hook=null;
      dispatch(()=>{try{f();}catch(error){fault(error);}});
    }
    const entry={notify};
    live.add(entry);
    const lease=Object.freeze({
      admitChild(){return admit(phase===0);},
      onCancel(callback){
        if(typeof callback!=="function")throw TypeError("cancellation callback required");
        if(phase!==0||hook!==null||issued)throw Error("E_OPERATION_CANCEL_HOOK");
        hook=callback;if(cancelled)notify();
      },
      settle(outcome,error){
        if(phase!==0)return false;
        if(!["ok","cancelled","fault"].includes(outcome))throw Error("invalid outcome");
        if(outcome==="fault")fault(error);
        phase=1;hook=null;
        if(outcome==="fault"&&failFast)requestCancel();
        return true;
      },
      retire(){
        if(phase!==1)return false;
        phase=2;live.delete(entry);active--;checkDrain();return true;
      }
    });
    issuedLeases.add(lease);
    return lease;
  }
  function requestCancel(){
    if(cancelled||drained)return false;
    open=false;cancelled=true;
    dispatch(()=>{for(const entry of [...live])entry.notify();});
    return true;
  }
  return Object.freeze({
    admit(parent){
      if(parent===undefined)return admit(open);
      if(!issuedLeases.has(parent))throw Error("E_SCOPE_PARENT");
      return parent.admitChild();
    },
    seal(){open=false;checkDrain();return drain;},
    requestCancel,
    get pending(){return active;},
    get sealed(){return !open;},
    get drained(){return drained;},
    get cancelled(){return cancelled;}
  });
}
