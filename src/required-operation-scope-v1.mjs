// Trusted single-isolate required-operation accounting; no process/guest integration.
// A launcher must await seal() before output shutdown. This is not TaskScope
// ownership, cancellation policy, or general supervisor delivery. Fault receipt
// reports first fault and count; callers must route individual failures separately.
export function createRequiredOperationScope(maxPending=64){
  if(!Number.isSafeInteger(maxPending)||maxPending<1||maxPending>65536)throw new RangeError("invalid operation limit");
  let open=true,active=0,failures=0,firstFailure,resolveDrain;
  const drain=new Promise(resolve=>{resolveDrain=resolve;});
  let drained=false;
  function checkDrain(){
    if(!open&&active===0&&!drained){
      drained=true;
      resolveDrain(Object.freeze({failures,firstFailure}));
    }
  }
  function admit(parentActive){
    if(!parentActive)throw Error("E_SCOPE_CLOSED");
    if(active===maxPending)throw Error("E_OPERATION_QUOTA");
    active++;
    let phase=0;
    const lease=Object.freeze({
      admitChild(){return admit(phase===0);},
      settle(outcome,error){
        if(phase!==0)return false;
        if(!["ok","cancelled","fault"].includes(outcome))throw Error("invalid outcome");
        if(outcome==="fault"){
          if(failures===0)firstFailure=error;
          failures++;
        }
        phase=1;
        return true;
      },
      retire(){
        if(phase!==1)return false;
        phase=2;active--;checkDrain();return true;
      }
    });
    return lease;
  }
  return Object.freeze({
    admit(){return admit(open);},
    seal(){open=false;checkDrain();return drain;},
    get pending(){return active;},
    get sealed(){return !open;},
    get drained(){return drained;}
  });
}
