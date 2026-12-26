// Host-only one-arm advisory timer. All methods run on one trusted runtime lane.
// Identity is opaque and never reused. No policy/endpoint commit authority.
const MAX_TICK = 9223372036854775807n;
const MAX_DELAY = 2147483647n;
const tick = v => typeof v === 'bigint' && v >= 0n && v <= MAX_TICK;
const id = v => Number.isSafeInteger(v) && v > 0;

export class PolicyTimer {
  #clock; #schedule; #clear; #current = null; #closed = false;
  constructor({clock, schedule = setTimeout, clear = clearTimeout} = {}) {
    if (typeof clock !== 'function' || typeof schedule !== 'function' || typeof clear !== 'function')
      throw new TypeError('trusted timer host functions required');
    this.#clock = clock; this.#schedule = schedule; this.#clear = clear;
  }
  // One active arm per instance. Caller supplies trusted identity fields and a
  // wake sink that only enqueues work on its runtime lane. Units: milliseconds.
  arm({generation, registration, version, deadline}, wake, onFailure = null) {
    if (onFailure !== null && typeof onFailure !== 'function')
      throw new TypeError('invalid timer failure sink');
    if (this.#closed) throw new Error('timer closed');
    if (!id(generation) || !id(registration) || !id(version) || !tick(deadline) || typeof wake !== 'function')
      throw new TypeError('invalid timer identity or wake sink');
    const now = this.#clock();
    if (!tick(now)) throw new RangeError('invalid timer clock');
    this.cancel();
    const token = Object.freeze({generation, registration, version, deadline});
    const entry = {token, wake, onFailure, handle: null, last: now, pending: null};
    this.#current = entry;
    this.#install(entry, now);
    return token;
  }
  #install(entry, now) {
    const remaining = entry.token.deadline > now ? entry.token.deadline - now : 0n;
    const delay = Number(remaining > MAX_DELAY ? MAX_DELAY : remaining);
    // Each chunk gets its own opaque delivery identity, even within one arm.
    const delivery = {};
    entry.pending = delivery;
    let returned = false;
    try {
      const handle = this.#schedule(() => {
        if (!returned) throw new Error('timer host invoked callback synchronously');
        this.#deliver(entry, delivery);
      }, delay);
      returned = true;
      entry.handle = handle;
    } catch (error) {
      if (this.#current === entry) this.#current = null;
      entry.pending = null; entry.wake = null; entry.onFailure = null;
      throw error;
    }
  }
  #deliver(entry, delivery) {
    if (this.#closed || this.#current !== entry || entry.pending !== delivery) return;
    entry.pending = null; entry.handle = null;
    // A later clock or re-arm failure must wake the owner too. Capture
    // the sink before cancellation clears the entry's retained callbacks.
    const fail = entry.onFailure;
    try {
      const now = this.#clock();
      if (!tick(now) || now < entry.last) throw new RangeError('invalid or backward timer clock');
      entry.last = now;
      if (now < entry.token.deadline) { this.#install(entry, now); return; }
    } catch (error) {
      this.cancel(entry.token);
      if (!fail) throw error;
      fail(error);
      return;
    }
    // Retire before external notification; duplicate/reentrant delivery is inert.
    this.#current = null;
    const wake = entry.wake; entry.wake = null; entry.onFailure = null;
    wake(entry.token);
  }
  cancel(expected = undefined) {
    const entry = this.#current;
    if (!entry || (expected !== undefined && expected !== entry.token)) return false;
    this.#current = null;
    const handle = entry.handle;
    entry.pending = null; entry.handle = null; entry.wake = null; entry.onFailure = null;
    if (handle !== null) this.#clear(handle);
    return true;
  }
  close() {
    if (this.#closed) return false;
    this.#closed = true; this.cancel(); return true;
  }
  get pending() { return this.#current !== null; }
}
