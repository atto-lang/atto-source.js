import {copyOwnedValue,copyOwnedValueWithBytes} from './worker-actor-copy.mjs';
const PROTOCOL = 'ores.js.worker.v1';
// Keep private ledger and admission checks attached to captured host intrinsics.
// This is resilience for the trusted adapter, not a hostile-JS sandbox.
const nativeApply=Reflect.apply,nativeSafeInteger=Number.isSafeInteger;
const nativeFreeze=Object.freeze,nativeHasOwn=Object.prototype.hasOwnProperty;
const nativeDefine=Object.defineProperty;
const NativePromise=Promise,nativeThen=Promise.prototype.then,nativeReject=Promise.reject;
const NativeMap=Map,nativeGet=Map.prototype.get,nativeSet=Map.prototype.set;
const nativeHas=Map.prototype.has,nativeDelete=Map.prototype.delete;
const nativeValues=Map.prototype.values,nativeClear=Map.prototype.clear;
const nativeSize=Object.getOwnPropertyDescriptor(Map.prototype,'size').get;
const nativeNext=Object.getPrototypeOf(nativeApply(nativeValues,new NativeMap(),[])).next;
const pendingSize=m=>nativeApply(nativeSize,m,[]);

// An Error message is not necessarily stringifiable (e.g. null-prototype
// structured-clone records). Never allow logging to interrupt settlement.
const errorText = error => {
  try {return String(error?.message ?? error).slice(0,512);}
  catch {return 'uninspectable actor failure';}
};
const DEFAULT_MAX_PENDING_BYTES=32*1024*1024;
const MAX_CONFIGURED_PENDING_BYTES=256*1024*1024;
// Single Worker per actor: fail closed on unsupported scheduling authority.
const UNSUPPORTED_PLACEMENT_KEYS = nativeFreeze([
  'placement','cpuAffinity','maxParallelTurns',
  'accelerator','gpuDeviceId','maxGpuInFlight',
  'maxParallelism','max_parallelism','minParallelism','min_parallelism',
  'poolSize','pool_size','pool','threadPool','threadPolicy',
  'affinity','threadAffinity','pinnedWorker','dedicatedWorker',
  'schedule','actor_schedule','actorSchedule'
]);

export function rejectUnsupportedWorkerPlacement(options) {
  if (!options || typeof options !== 'object')
    throw new TypeError('worker actor options must be an object');
  for(let i=0;i<UNSUPPORTED_PLACEMENT_KEYS.length;i++){
    const key=UNSUPPORTED_PLACEMENT_KEYS[i];
    if(nativeApply(nativeHasOwn,options,[key])) {
      throw new TypeError(
        (i<6
          ? 'JavaScript Worker backend cannot guarantee CPU/GPU placement: '
          : 'JavaScript Worker backend cannot guarantee elastic actor scheduling: ') + key);
    }
  }
}
export function createWorkerActorClient({worker, moduleUrl, exportName = 'receive', mode = 'handler', maxPending = 64,
  maxPendingBytes = DEFAULT_MAX_PENDING_BYTES}) {
  if (!worker || typeof worker.postMessage !== 'function' || typeof worker.terminate !== 'function')
    throw new TypeError('invalid Worker');
  if (typeof moduleUrl !== 'string' || !moduleUrl || typeof exportName !== 'string' ||
      !/^[A-Za-z_][A-Za-z0-9_]*$/.test(exportName) || (mode!=='handler'&&mode!=='call'))
    throw new TypeError('invalid entrypoint');
  if (!nativeSafeInteger(maxPending) || maxPending < 1 || maxPending > 65536)
    throw new RangeError('invalid mailbox limit');
  if(!nativeSafeInteger(maxPendingBytes)||maxPendingBytes<1||
     maxPendingBytes>MAX_CONFIGURED_PENDING_BYTES)
    throw new RangeError('invalid actor mailbox byte limit');
  const pending = new NativeMap();
  let pendingBytes=0;
  let nextId = 1, closed = false, ready = false;
  let readyResolve, readyReject, deliveryResolve, deliveryReject;
  const readyPromise = new NativePromise((resolve,reject) => {readyResolve = resolve; readyReject = reject;});
  // Public readiness is observable and mutable by host callers. Keep internal
  // scheduling separate; native then still performs a species lookup. An own
  // undefined constructor selects the intrinsic Promise without user callbacks.
  const deliveryReady=new NativePromise((resolve,reject)=>{deliveryResolve=resolve;deliveryReject=reject;});
  nativeDefine(deliveryReady,'constructor',{value:undefined});
  void nativeApply(nativeThen,deliveryReady,[undefined,()=>{}]);
  void nativeApply(nativeThen,readyPromise,[undefined,()=>{}]); // callers can await actor.ready explicitly
  // Failed Worker termination must not create an unhandled host rejection.
  // Record the termination promise before calling the Worker to handle
  // reentrant error events and ensure exactly one termination attempt.
  let terminationPromise;
  function terminateWorker() {
    if (terminationPromise) return terminationPromise;
    let resolveTermination, rejectTermination;
    terminationPromise = new NativePromise((resolve, reject) => {
      resolveTermination = resolve;
      rejectTermination = reject;
    });
    void nativeApply(nativeThen,terminationPromise,[undefined,()=>{}]);
    try { resolveTermination(worker.terminate()); }
    catch (error) { rejectTermination(error); }
    return terminationPromise;
  }
  function shutdown(error) {
    if (closed) return;
    closed = true;
    if (!ready) {deliveryReject(error);readyReject(error);}
    const it=nativeApply(nativeValues,pending,[]);
    for(let step=nativeApply(nativeNext,it,[]);!step.done;step=nativeApply(nativeNext,it,[]))step.value.reject(error);
    nativeApply(nativeClear,pending,[]);
    pendingBytes=0;
  }
  function release(id){
    const entry=nativeApply(nativeGet,pending,[id]);
    if(!entry)return;
    nativeApply(nativeDelete,pending,[id]);
    pendingBytes-=entry.bytes;
  }
  // Worker frames are from the trusted adapter, but malformed/unexpected
  // control frames must still revoke outstanding receipts, never hang them.
  function failProtocol(message) {
    shutdown(new Error(message));
    void terminateWorker();
  }
  function onFrame(frame) {
    if (closed) return;
    // Snapshot kind once: accessor-backed test transports can mutate control
    // properties between reads; never validate one kind and execute another.
    if (!frame || typeof frame !== 'object') {
      failProtocol('invalid actor frame');return;
    }
    const protocol=frame.protocol;
    if(closed)return;
    if(protocol!==PROTOCOL){failProtocol('invalid actor frame');return;}
    const kind=frame.kind;
    if(closed)return;
    if(kind!=='ready'&&kind!=='fatal'&&kind!=='result'){
      failProtocol('invalid actor frame');return;
    }
    if (kind === 'ready') {
      if (ready) {shutdown(new Error('duplicate actor ready'));void terminateWorker();return;}
      if(closed)return;
      ready = true; deliveryResolve(); readyResolve();
    } else if (kind === 'fatal') {
      shutdown(new Error('actor startup/protocol failure: ' + errorText(frame.error)));
      void terminateWorker();
    } else if (kind === 'result') {
      if (!ready) {failProtocol('actor result before ready');return;}
      // Control properties may be accessors in custom Worker transports.
      // Match and release the very same receipt, even if an id getter changes.
      const id=frame.id;
      if(closed)return;
      const entry = nativeApply(nativeGet,pending,[id]);
      if (!entry) {shutdown(new Error('unexpected actor response id'));void terminateWorker();return;}
      if(!entry.posting){failProtocol('actor result before delivery');return;}
      // Like the response id, ok must be read exactly once before settlement.
      const ok = frame.ok;
      if(closed||nativeApply(nativeGet,pending,[id])!==entry)return;
      if (ok === true) {
        // A Worker response is a new ownership boundary. Even trusted adapter
        // code can regress and return a SharedArrayBuffer, or a test Worker
        // can forge a success frame. Never expose such aliases to callers.
        let snapshot;
        try {snapshot = entry.reply ? copyOwnedValue(frame.value) : undefined;}
        catch {
          failProtocol('invalid actor response payload');
          return;
        }
        if(closed||nativeApply(nativeGet,pending,[id])!==entry)return;
        release(id);
        entry.resolve(snapshot);
      } else if (ok === false) {
        // Parse the negative result before revoking its receipt. An accessor-
        // throwing frame.error must fail the whole protocol and reject every
        // outstanding promise, including this one. Releasing first would
        // orphan the promise because shutdown no longer finds its entry.
        const reason=errorText(frame.error);
        if(closed||nativeApply(nativeGet,pending,[id])!==entry)return;
        release(id);
        entry.reject(new Error('actor delivery failed: '+reason));
      } else {
        failProtocol('invalid actor response');
      }
    }
  }
  // Real Workers deliver events asynchronously, but injected/custom transports
  // may synchronously reenter a callback through accessor-backed frame data
  // or error messages. Do not let a nested reply settle a receipt before the
  // enclosing failed frame has been adjudicated.
  let dispatchingHostEvent = false;
  function dispatchHostEvent(action) {
    if (dispatchingHostEvent) {
      failProtocol('reentrant actor event');
      return;
    }
    dispatchingHostEvent = true;
    try {action();}
    catch {failProtocol('invalid actor frame');}
    finally {dispatchingHostEvent = false;}
  }
  if (typeof worker.addEventListener === 'function') {
    worker.addEventListener('message', event =>
      dispatchHostEvent(() => onFrame(event.data)));
    worker.addEventListener('error', () => dispatchHostEvent(() => {
      shutdown(new Error('worker execution failure'));
      void terminateWorker();
    }));
    worker.addEventListener('messageerror', () => dispatchHostEvent(() => {
      shutdown(new Error('worker message decoding failure'));
      void terminateWorker();
    }));
  } else if (typeof worker.on === 'function') {
    worker.on('message', frame => dispatchHostEvent(() => onFrame(frame)));
    worker.on('error', error => dispatchHostEvent(() => {
      shutdown(new Error('worker execution failure: ' + errorText(error)));
      void terminateWorker();
    }));
    worker.on('messageerror', () => dispatchHostEvent(() => {
      shutdown(new Error('worker message decoding failure'));
      void terminateWorker();
    }));
    worker.on('exit', code => dispatchHostEvent(() =>
      shutdown(new Error('worker exited: ' + code))));
  } else throw new TypeError('Worker event interface unsupported');
  try {worker.postMessage({protocol: PROTOCOL,kind:'init',moduleUrl,exportName,mode,maxPending,maxPendingBytes});}
  catch (error) {shutdown(error);void terminateWorker();}
  // Synchronous, atomic host-side admission. Success reserves a private
  // owned snapshot, not an actor execution or an acknowledged send.
  function trySend(value, reply) {
    if (closed) return nativeFreeze({accepted:false,reason:'actor closed'});
    if (pendingSize(pending) >= maxPending)
      return nativeFreeze({accepted:false,reason:'actor mailbox capacity exceeded'});
    if (!nativeSafeInteger(nextId))
      return nativeFreeze({accepted:false,reason:'actor message id exhausted'});
    // Reject invalid payloads as errors, never classify them as capacity.
    // Snapshot before consuming message ID or byte credit.
    let snapshot,bytes;
    try {({value:snapshot,bytes}=copyOwnedValueWithBytes(value));}
    catch (error) {
      if(closed)return nativeFreeze({accepted:false,reason:'actor closed'});
      throw error;
    }
    // Host proxy descriptor traps can reenter send/close during validation.
    // Revalidate every reservation predicate before committing a receipt.
    if(closed)return nativeFreeze({accepted:false,reason:'actor closed'});
    if(pendingSize(pending)>=maxPending)
      return nativeFreeze({accepted:false,reason:'actor mailbox capacity exceeded'});
    if(!nativeSafeInteger(nextId))
      return nativeFreeze({accepted:false,reason:'actor message id exhausted'});
    if (bytes>maxPendingBytes-pendingBytes)
      return nativeFreeze({accepted:false,reason:'actor mailbox byte capacity exceeded'});
    // Create the completion before mutating the ledger. A failed setup
    // after admission must release its exact receipt and settle the promise.
    let resolve,reject;
    const completion=new NativePromise((yes,no)=>{resolve=yes;reject=no;});
    const id=nextId++;
    nativeApply(nativeSet,pending,[id,{resolve,reject,reply,bytes,posting:false}]);
    pendingBytes+=bytes;
    try {
      void nativeApply(nativeThen,deliveryReady,[() => {
        const entry=nativeApply(nativeGet,pending,[id]);
        if (!entry || closed) return;
        // Linearize handoff immediately before invoking the transport. A
        // synchronous transport may reply within postMessage; a reserved-only
        // receipt may not be settled by a premature result.
        try {
          // Property lookup may invoke a host getter. Resolve the transport
          // before granting dispatch authority, then revalidate the receipt.
          const post=worker.postMessage;
          if(closed||nativeApply(nativeGet,pending,[id])!==entry)return;
          if(typeof post!=='function')throw new TypeError('invalid Worker postMessage');
          entry.posting=true;
          nativeApply(post,worker,[{protocol:PROTOCOL,kind:'deliver',id,reply,value:snapshot}]);
        } catch (error) {release(id);reject(error);}
      },error=>{release(id);reject(error);}]);
    } catch(error) {
      // Defensive rollback for unexpected registration failures. The private
      // delivery gate never consults public readiness species.
      release(id);reject(error);
    }
    return nativeFreeze({accepted:true,completion});
  }
  function send(value, reply) {
    try {
      const attempt=trySend(value,reply);
      return attempt.accepted ? attempt.completion : nativeApply(nativeReject,NativePromise,[new Error(attempt.reason)]);
    } catch(error) {return nativeApply(nativeReject,NativePromise,[error]);}
  }
  return nativeFreeze({
    get ready() {return readyPromise;},
    get pending() {return pendingSize(pending);},
    get pendingBytes() {return pendingBytes;},
    request(value) {return send(value,true);},
    tell(value) {return send(value,false);},
    // Explicit local admission Result. Caller must await completion on success.
    tryRequest(value) {return trySend(value,true);},
    tryTell(value) {return trySend(value,false);},
    async close() {shutdown(new Error('actor closed'));await terminateWorker();}
  });
}
