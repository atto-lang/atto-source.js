// Trusted host only. Construct one coordinator per authority namespace.
// The provider owns expiry and checks the grant atomically with each write.
import { DurableLockQueues } from './durable-lock-queues.mjs';

export class ActorCoordination {
  #queue;
  #provider;
  #pending = new Map();
  #scheduled = false;

  constructor(generation, provider, limits = {}) {
    for (const name of ['acquire', 'release', 'publish']) {
      if (typeof provider?.[name] !== 'function') throw new TypeError(name);
    }
    this.#provider = provider;
    // Serial invocation admission belongs to the actor scheduler.
    this.#queue = new DurableLockQueues(generation, {...limits, byOperation: true});
  }

  run(request, body, {signal} = {}) {
    if (typeof body !== 'function') throw new TypeError('body');
    if (signal !== undefined && !(signal instanceof AbortSignal)) throw new TypeError('signal');
    signal?.throwIfAborted();
    const {ticket} = this.#queue.enqueue(request);
    return new Promise((resolve, reject) => {
      const controller = new AbortController();
      const cancel = () => {
        if (!this.#pending.has(ticket)) return;
        controller.abort(signal?.reason);
        if (!entry.running) {
          this.#queue.cancelQueued(ticket);
          this.#pending.delete(ticket);
          signal?.removeEventListener('abort', cancel);
          reject(controller.signal.reason);
          this.#schedule();
        }
      };
      const entry = {body, resolve, reject, controller, cancel, signal, running:false};
      this.#pending.set(ticket, entry);
      signal?.addEventListener('abort', cancel, {once:true});
      this.#schedule();
    });
  }

  // The trusted host links an already compiled, pure signed-i64 transition.
  // No queue ticket, grant, capability or provider crosses the scalar ABI.
  runTransition(request, transition, input, options) {
    const i64 = n => typeof n === 'bigint' && BigInt.asIntN(64,n) === n;
    if (typeof transition !== 'function' || !i64(input))
      throw new TypeError('expected a transition and signed i64 input');
    if (typeof this.#provider.snapshot !== 'function')
      throw new TypeError('provider does not support snapshots');
    return this.run(request, async (publish, signal, snapshot) => {
      const {revision, value} = await snapshot();
      signal.throwIfAborted();
      if (!i64(revision) || revision < 0n || !i64(value))
        throw new TypeError('invalid provider snapshot');
      const next = await transition(value,input);
      signal.throwIfAborted();
      if (!i64(next)) throw new TypeError('expected signed i64 output');
      return publish(revision,next);
    }, options);
  }

  #schedule() {
    if (this.#scheduled) return;
    this.#scheduled = true;
    queueMicrotask(() => {
      this.#scheduled = false;
      for (const ticket of this.#queue.readyHeads()) {
        const entry = this.#pending.get(ticket);
        if (!entry || !this.#queue.claim(ticket)) continue;
        entry.running = true;
        this.#execute(ticket,entry).then(entry.resolve,entry.reject);
      }
    });
  }

  async #execute(ticket, entry) {
    const {signal} = entry.controller;
    let dispatched = false;
    try {
      signal.throwIfAborted();
      const grant = await this.#provider.acquire(ticket,signal);
      let active = true;
      let inflight;
      const reads = new Set();
      try {
        signal.throwIfAborted();
        const publish = (revision, value) => {
          signal.throwIfAborted();
          if (!active || inflight) throw new Error('inactive or already writing');
          inflight = Promise.resolve().then(() => {
            signal.throwIfAborted();
            dispatched = true;
            return this.#provider.publish(grant,revision,value);
          });
          inflight.catch(() => {}); // observed again during mandatory settlement
          return inflight;
        };
        const snapshot = () => {
          signal.throwIfAborted();
          if (!active || inflight) throw new Error('inactive or already writing');
          const read = Promise.resolve(this.#provider.snapshot(grant));
          reads.add(read);
          const settled = () => reads.delete(read);
          read.then(settled, settled);
          return read;
        };
        const result = await entry.body(publish,signal,snapshot);
        signal.throwIfAborted();
        return result;
      } finally {
        active = false;
        // No new I/O may enter after closing the scope. Read errors belong
        // to their callers, but pending reads still hold the grant.
        if (reads.size) await Promise.allSettled(reads);
        try { await inflight; } finally { await this.#provider.release(grant); }
      }
    } catch (cause) {
      if (!dispatched) throw cause;
      throw Object.assign(new Error('resolve operation before retry', {cause}), {
        code: 'E_COORDINATION_OUTCOME_UNKNOWN',
        operationId: ticket.operationId
      });
    } finally {
      this.#queue.finish(ticket);
      this.#pending.delete(ticket);
      entry.signal?.removeEventListener('abort',entry.cancel);
      this.#schedule();
    }
  }

  // The supervisor fences new admissions before retiring the incarnation.
  retire(actorId, generation) {
    for (const [ticket,entry] of this.#pending) {
      if (ticket.actorId === actorId && ticket.actorGeneration === generation) entry.cancel();
    }
  }

  quiesce() {
    this.#queue.quiesce();
    for (const entry of this.#pending.values()) entry.cancel();
  }

  get drained() { return this.#queue.drained; }
}
