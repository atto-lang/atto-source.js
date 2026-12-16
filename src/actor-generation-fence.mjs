/**
 * Actor-generation lease for compiler-lowered continuations.
 *
 * A lease is issued only by capture() and cannot be reconstructed by calling
 * lease.constructor. The fence authenticates the lease identity before
 * running a synchronous commit; generation advances invalidate old leases.
 * JavaScript is run-to-completion within one isolate.
 */
const ISSUED_LEASES = new WeakMap();
const issuedGet = Function.prototype.call.bind(WeakMap.prototype.get);
const issuedSet = Function.prototype.call.bind(WeakMap.prototype.set);
const freeze = Object.freeze;
const LEASE_FACTORY_KEY = Symbol('actor-generation-lease-factory');

export class ActorGenerationFence {
  #generation = 1;
  #commitInProgress = false;
  #closed = false;

  get closed() { return this.#closed; }
  get generation() { return this.#generation; }

  capture() {
    if (this.#closed) throw new Error('actor generation fence is closed');
    const lease = new ActorGenerationLease(LEASE_FACTORY_KEY);
    issuedSet(ISSUED_LEASES, lease, {
      owner:this, generation:this.#generation,
      current: () => this.#current(lease),
      tryRun: commit => this.#tryRun(lease, commit)
    });
    return freeze(lease);
  }

  advanceGeneration() {
    if (this.#closed) throw new Error('actor generation fence is closed');
    if (this.#commitInProgress)
      throw new Error('actor generation cannot advance inside a fenced commit');
    if (!Number.isSafeInteger(this.#generation) ||
        this.#generation >= Number.MAX_SAFE_INTEGER)
      throw new Error('actor generation exhausted');
    return ++this.#generation;
  }

  // Logical terminal seal only; the caller still owns worker/task teardown.
  close() {
    if (this.#commitInProgress)
      throw new Error('actor generation cannot close inside a fenced commit');
    if (this.#closed) return false;
    this.#closed = true;
    return true;
  }

  _current(lease) { return this.#current(lease); }

  #current(lease) {
    const identity = issuedGet(ISSUED_LEASES, lease);
    return !this.#closed && identity?.owner === this && this.#generation === identity.generation;
  }

  _tryRun(lease, commit) { return this.#tryRun(lease, commit); }

  #tryRun(lease, commit) {
    if (typeof commit !== 'function')
      throw new TypeError('generation commit must be a function');
    if (!this.#current(lease)) return false;
    if (this.#commitInProgress)
      throw new Error('generation commit must not re-enter its fence');

    this.#commitInProgress = true;
    let result;
    try {
      result = commit();
    } finally {
      this.#commitInProgress = false;
    }
    if (typeof result !== 'boolean')
      throw new TypeError('generation commit must return a synchronous boolean');
    return result;
  }
}

class ActorGenerationLease {
  constructor(factoryKey) {
    if (factoryKey !== LEASE_FACTORY_KEY)
      throw new TypeError('generation leases must be captured from their fence');
  }

  get generation() { return issuedGet(ISSUED_LEASES, this).generation; }
  get current() { return issuedGet(ISSUED_LEASES, this).current(); }

  tryRun(commit) {
    return issuedGet(ISSUED_LEASES, this).tryRun(commit);
  }
}

// Genuine frozen leases must not inherit replaceable commit/accessor methods.
freeze(ActorGenerationLease.prototype);
