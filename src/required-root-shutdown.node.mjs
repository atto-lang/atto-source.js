import {MessageChannel} from 'node:worker_threads';

// Trusted Node launcher hook, called after normal main return. One ref'ed
// message port keeps the process alive even while every operation waits on
// readiness. No periodic polling or task per pending operation is required.
// Optional trusted AbortSignal requests cancellation before required drain.
// It never forces retirement or aborts physical output. The caller owns exit.
export async function finishRequiredRoot(scope, outputs, intended=0, timeoutMs=5000, signal=undefined) {
  if(!Number.isSafeInteger(intended)||intended<0||intended>255||
     !Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000)
    throw new RangeError('invalid shutdown policy');
  if(signal!==undefined&&!(signal instanceof AbortSignal))throw new TypeError('AbortSignal required');
  const cancel=()=>scope.requestCancel();
  const {port1,port2}=new MessageChannel();
  port1.ref();
  try {
    if(signal!==undefined){
      signal.addEventListener('abort',cancel,{once:true});
      if(signal.aborted)cancel();
    }
    let required;
    try{required=await scope.seal();}
    finally{signal?.removeEventListener('abort',cancel);}
    const exitCode=intended!==0?intended:(required.failures||scope.cancelled)?1:0;
    const output=await outputs.shutdown(exitCode,timeoutMs);
    // Logical timeout/failure does not authorize physical endpoint reuse.
    const physical=await outputs.quiescence;
    return Object.freeze({required,output,physical});
  } finally {
    port1.close();port2.close();
  }
}
