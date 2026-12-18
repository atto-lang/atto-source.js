import {SelectableI64Channel} from './selectable-i64-channel.mjs';

// Trusted single-isolate host operation. No guest task, discarded-result Promise,
// arbitrary guest callback, or polling. Timers yield to the host between quanta.
// A launcher must await scope.seal() before sealing its output endpoints.
export function startRequiredI64Pump(scope, source, destination, quantum=16, mode='discard', parent=undefined) {
  if (!(source instanceof SelectableI64Channel) ||
      !(destination instanceof SelectableI64Channel) || source===destination)
    throw new TypeError('distinct signed-i64 channels required');
  if (!Number.isSafeInteger(quantum) || quantum<1 || quantum>1024)
    throw new RangeError('invalid pump quantum');
  if(mode!=='discard'&&mode!=='join')throw new RangeError('invalid pump disposition');
  const lease=scope.admit(parent);
  let resolve,completion,receipt;
  if(mode==='join')completion=new Promise(r=>{resolve=r;});
  let timer=null, read=null, write=null, running=false, terminal=false, retired=false;
  let waitKind=null, outcome=null;
  function unsubscribe() {
    waitKind=null;
    if(read!==null){read.close();read=null;}
    if(write!==null){write.close();write=null;}
  }
  function retire() {
    if(terminal&&!running&&!retired){retired=true;lease.retire();if(resolve)resolve(receipt);}
  }
  function finish(kind,error) {
    if(terminal)return false;
    terminal=true;outcome=kind;
    if(resolve)receipt=Object.freeze({kind,...(kind==='fault'?{error}:{})});
    if(timer!==null){clearTimeout(timer);timer=null;}
    unsubscribe();lease.settle(kind,error);retire();return true;
  }
  function request() {
    if(terminal||timer!==null)return;
    try {timer=setTimeout(turn,0);} catch(error){finish('fault',error);}
  }
  function wait(kind) {
    waitKind=kind;
    // Readiness subscriptions are advisory. Ignore the already-ready opposite
    // endpoint except its terminal state; otherwise a full/empty pump spins.
    read=source.subscribeReadable(()=>{
      if(!terminal&&(waitKind==='source_empty'||(waitKind!==null&&source.closed&&source.size===0)))request();
    });
    if(terminal){unsubscribe();return;}
    write=destination.subscribeWritable(()=>{
      if(!terminal&&(waitKind==='destination_full'||(waitKind!==null&&destination.closed)))request();
    });
    if(terminal)unsubscribe();
  }
  function turn() {
    timer=null;if(terminal)return;
    running=true;
    try {
      unsubscribe();
      for(let i=0;i<quantum&&!terminal;i++){
        const receipt=SelectableI64Channel.tryTransferDeferred(source,destination);
        if(receipt.kind==='transferred'){receipt.publish();continue;}
        if(receipt.kind==='source_eof'){finish('ok');return;}
        if(receipt.kind==='destination_closed'){finish('fault',new Error('E_PUMP_DESTINATION_CLOSED'));return;}
        wait(receipt.kind);return;
      }
      if(!terminal)request();
    } catch(error){finish('fault',error);}
    finally {running=false;retire();}
  }
  try{lease.onCancel(()=>finish('cancelled'));request();}
  catch(error){finish('fault',error);}
  return Object.freeze({cancel:()=>finish('cancelled'),get outcome(){return outcome;},get retired(){return retired;},...(completion?{completion}:{})});
}
