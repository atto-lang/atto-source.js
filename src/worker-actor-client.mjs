import {copyOwnedValue,copyOwnedValueWithBytes} from './worker-actor-copy.mjs';
const PROTOCOL = 'ores.js.worker.v1';
// An Error message is not necessarily stringifiable (e.g. null-prototype
// structured-clone records). Never allow logging to interrupt settlement.
const errorText = error => {
  try {return String(error?.message ?? error).slice(0,512);}
  catch {return 'uninspectable actor failure';}
};
const DEFAULT_MAX_PENDING_BYTES=32*1024*1024;
const MAX_CONFIGURED_PENDING_BYTES=256*1024*1024;
// Single Worker per actor: fail closed on unsupported scheduling authority.
const UNSUPPORTED_PLACEMENT_KEYS = Object.freeze([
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
  for (const key of UNSUPPORTED_PLACEMENT_KEYS) {
    if (Object.prototype.hasOwnProperty.call(options,key)) {
      throw new TypeError(
        (['placement','cpuAffinity','maxParallelTurns','accelerator','gpuDeviceId','maxGpuInFlight'].includes(key)
          ? 'JavaScript Worker backend cannot guarantee CPU/GPU placement: '
          : 'JavaScript Worker backend cannot guarantee elastic actor scheduling: ') + key);
    }
  }
}
// A supervised worker starts closed to DATA. Only its trusted host receives
// the control object. Old clients retain their pre-ready queue contract.
export function createWorkerActorClient(options) {
  return connect(options, false);
}
export function createSupervisedWorkerActorClient(options) {
  return connect(options, true);
}
function connect({worker, moduleUrl, exportName = 'receive', mode = 'handler', maxPending = 64,
  maxPendingBytes = DEFAULT_MAX_PENDING_BYTES}, supervised) {
  if (!worker || typeof worker.postMessage !== 'function' || typeof worker.terminate !== 'function')
    throw new TypeError('invalid Worker');
  if (typeof moduleUrl !== 'string' || !moduleUrl || typeof exportName !== 'string' ||
      !/^[A-Za-z_][A-Za-z0-9_]*$/.test(exportName) || !['handler','call'].includes(mode))
    throw new TypeError('invalid entrypoint');
  if (!Number.isSafeInteger(maxPending) || maxPending < 1 || maxPending > 65536)
    throw new RangeError('invalid mailbox limit');
  if(!Number.isSafeInteger(maxPendingBytes)||maxPendingBytes<1||
     maxPendingBytes>MAX_CONFIGURED_PENDING_BYTES)
    throw new RangeError('invalid actor mailbox byte limit');
  const pending = new Map();
  let pendingBytes=0;
  let nextId = 1, closed = false, ready = false;
  let health = 'Unknown', faulted = false, retired = false;
  let readyResolve, readyReject;
  const readyPromise = new Promise((resolve,reject) => {readyResolve = resolve; readyReject = reject;});
  void readyPromise.catch(() => {}); // callers can await actor.ready explicitly
  // Failed Worker termination must not create an unhandled host rejection.
  // Record the termination promise before calling the Worker to handle
  // reentrant error events and ensure exactly one termination attempt.
  let terminationPromise;
  function terminateWorker() {
    if (terminationPromise) return terminationPromise;
    let resolveTermination, rejectTermination;
    terminationPromise = new Promise((resolve, reject) => {
      resolveTermination = resolve;
      rejectTermination = reject;
    });
    void terminationPromise.catch(() => {});
    try { resolveTermination(worker.terminate()); }
    catch (error) { rejectTermination(error); }
    return terminationPromise;
  }
  function shutdown(error) {
    if (closed) return;
    closed = true;
    if (!ready) readyReject(error);
    for (const p of pending.values()) p.reject(error);
    pending.clear();
    pendingBytes=0;
  }
  function release(id){
    const entry=pending.get(id);
    if(!entry)return;
    pending.delete(id);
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
    const kind = frame && typeof frame === 'object' ? frame.kind : undefined;
    if (!frame || typeof frame !== 'object' || frame.protocol !== PROTOCOL ||
        !['ready','fatal','result'].includes(kind)) {
      failProtocol('invalid actor frame');return;
    }
    if (kind === 'ready') {
      if (ready) {shutdown(new Error('duplicate actor ready'));void terminateWorker();return;}
      if(closed)return;
      health = 'Healthy';
      ready = true; readyResolve();
    } else if (kind === 'fatal') {
      // Fence before formatting even a transport-provided error.
      if (supervised) fencePanic();
      shutdown(new Error('actor startup/protocol failure: ' + errorText(frame.error)));
      void terminateWorker();
    } else if (kind === 'result') {
      if (!ready) {failProtocol('actor result before ready');return;}
      // Control properties may be accessors in custom Worker transports.
      // Match and release the very same receipt, even if an id getter changes.
      const id=frame.id;
      const entry = pending.get(id);
      if (!entry) {shutdown(new Error('unexpected actor response id'));void terminateWorker();return;}
      // Like the response id, ok must be read exactly once before settlement.
      const ok = frame.ok;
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
        if(closed||pending.get(id)!==entry)return;
        release(id);
        entry.resolve(snapshot);
      } else if (ok === false) {
        // Parse the negative result before revoking its receipt. An accessor-
        // throwing frame.error must fail the whole protocol and reject every
        // outstanding promise, including this one. Releasing first would
        // orphan the promise because shutdown no longer finds its entry.
        const reason=errorText(frame.error);
        if(closed||pending.get(id)!==entry)return;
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
      if (supervised) fencePanic();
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
  function fencePanic() {
    faulted = true;
    health = 'Unhealthy';
  }
  function refused(code, reason) {
    return Object.freeze(supervised ? {accepted:false,code,reason} : {accepted:false,reason});
  }
  function denial(restricted) {
    if (supervised && faulted && !retired)
      return refused('UNHEALTHY','actor unhealthy');
    if (closed) return refused('TERMINATED','actor closed');
    if (!supervised) return;
    if (!ready) return refused('INITIALIZING','actor initializing');
    if (health !== 'Healthy' && !(restricted && health === 'Degraded'))
      return refused('UNHEALTHY','actor unhealthy');
  }
  // Synchronous, atomic host-side admission. Success reserves a private
  // owned snapshot, not an actor execution or an acknowledged send.
  function trySend(value, reply, restricted = false) {
    const denied = denial(restricted);
    if (denied) return denied;
    if (pending.size >= maxPending)
      return refused('MAILBOX_FULL','actor mailbox capacity exceeded');
    if (!Number.isSafeInteger(nextId))
      return refused('ID_EXHAUSTED','actor message id exhausted');
    // Reject invalid payloads as errors, never classify them as capacity.
    // Snapshot before consuming message ID or byte credit.
    let snapshot,bytes;
    try {({value:snapshot,bytes}=copyOwnedValueWithBytes(value));}
    catch (error) {
      const stopped = denial(restricted);
      if (stopped) return stopped;
      throw error;
    }
    // Host proxy descriptor traps can reenter send/close during validation.
    // Revalidate every reservation predicate before committing a receipt.
    const revoked = denial(restricted);
    if (revoked) return revoked;
    if(pending.size>=maxPending)
      return refused('MAILBOX_FULL','actor mailbox capacity exceeded');
    if(!Number.isSafeInteger(nextId))
      return refused('ID_EXHAUSTED','actor message id exhausted');
    if (bytes>maxPendingBytes-pendingBytes)
      return refused('BYTE_LIMIT','actor mailbox byte capacity exceeded');
    const id=nextId++;
    pendingBytes+=bytes;
    const completion=new Promise((resolve,reject) => {
      pending.set(id,{resolve,reject,reply,bytes});
      void readyPromise.then(() => {
        if (!pending.has(id) || closed) return;
        try {worker.postMessage({protocol:PROTOCOL,kind:'deliver',id,reply,value:snapshot});}
        catch (error) {release(id);reject(error);}
      },reject);
    });
    return Object.freeze({accepted:true,completion});
  }
  function send(value, reply) {
    try {
      const attempt=trySend(value,reply);
      if (attempt.accepted) return attempt.completion;
      const error = new Error(attempt.reason);
      if (supervised) error.code = attempt.code;
      return Promise.reject(error);
    } catch(error) {return Promise.reject(error);}
  }
  async function close() {
    retired = true;
    shutdown(new Error('actor closed'));
    await terminateWorker();
  }
  const actor = Object.freeze({
    get ready() {return readyPromise;},
    get pending() {return pending.size;},
    get pendingBytes() {return pendingBytes;},
    request(value) {return send(value,true);},
    tell(value) {return send(value,false);},
    // Explicit local admission Result. Caller must await completion on success.
    tryRequest(value) {return trySend(value,true);},
    tryTell(value) {return trySend(value,false);},
    ...(supervised ? {} : {close})
  });
  if (!supervised) return actor;
  // Each closure is bound to a single Worker. No actor id, health snapshot,
  // message flag or callback supplied by a sender grants control authority.
  const control = Object.freeze({
    setHealth(next) {
      if (!ready || closed || faulted || !['Healthy','Degraded','Unknown','Unhealthy'].includes(next))
        return false;
      health = next;
      return true;
    },
    tryRestrictedRequest(value) {return trySend(value,true,true);},
    tryRestrictedTell(value) {return trySend(value,false,true);},
    panic() {
      if (closed || faulted) return false;
      fencePanic();
      shutdown(new Error('actor panic'));
      void terminateWorker();
      return true;
    },
    close
  });
  return Object.freeze({actor,control});
}
