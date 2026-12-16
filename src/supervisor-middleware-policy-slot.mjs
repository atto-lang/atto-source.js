// Trusted, single JS owner-lane component. No worker transport or guest exposure.
// The supervisor supplies coherent immutable snapshots and authentic cleanup.
// Retention drain does not establish physical code reclamation.
const MAX_I64 = (1n << 63n) - 1n;
const validId = n => typeof n === 'bigint' && n > 0n && n <= MAX_I64;
const validBound = n => Number.isSafeInteger(n) && n > 0 && n <= 65536;
const validPolicy = p => p !== null && p !== undefined;

export class SupervisorMiddlewarePolicySlot {
  #scope; #generation; #maxGenerations; #maxPins;
  #entries = new Map(); #pins = new Map(); #serial = 0n; #sealed = false;
  constructor(scope, generation, initial, maxGenerations, maxPins) {
    if (!validId(scope) || !validId(generation) || !validPolicy(initial) ||
        !validBound(maxGenerations) || !validBound(maxPins)) {
      throw new TypeError('invalid supervisor policy slot');
    }
    this.#scope = scope;
    this.#generation = generation;
    this.#maxGenerations = maxGenerations;
    this.#maxPins = maxPins;
    this.#entries.set(generation, {policy: initial, pins: 0});
  }
  get generation() { return this.#generation; }
  get sealed() { return this.#sealed; }
  get drained() { return this.#sealed && this.#pins.size === 0; }
  get activePins() { return this.#pins.size; }
  get retainedGenerations() { return this.#entries.size; }
  retains(generation) { return this.#entries.has(generation); }
  acquire() {
    if (this.#sealed || this.#pins.size === this.#maxPins || this.#serial === MAX_I64) return null;
    const receipt = Object.freeze({scope: this.#scope, generation: this.#generation, serial: this.#serial + 1n});
    this.#pins.set(receipt, this.#generation);
    this.#serial = receipt.serial;
    this.#entries.get(this.#generation).pins++;
    return receipt;
  }
  // Identity rather than field equality: copies, proxies and other slot receipts
  // are not local capabilities. Do not use these objects as wire receipts.
  policy(receipt) {
    const g = this.#pins.get(receipt);
    return g === undefined ? undefined : this.#entries.get(g).policy;
  }
  publish(expected, replacement) {
    if (!validPolicy(replacement) || this.#sealed || expected !== this.#generation ||
        this.#generation === MAX_I64) return false;
    const current = this.#entries.get(this.#generation);
    if (current.pins !== 0 && this.#entries.size === this.#maxGenerations) return false;
    const next = this.#generation + 1n;
    this.#entries.set(next, {policy: replacement, pins: 0});
    if (current.pins === 0) this.#entries.delete(this.#generation);
    this.#generation = next;
    return true;
  }
  seal() {
    if (this.#sealed) return;
    this.#sealed = true;
    if (this.#entries.get(this.#generation).pins === 0) this.#entries.delete(this.#generation);
  }
  releaseAfterCleanup(receipt) {
    const g = this.#pins.get(receipt);
    if (g === undefined) return false;
    const entry = this.#entries.get(g);
    this.#pins.delete(receipt);
    entry.pins--;
    if (entry.pins === 0 && (this.#sealed || g !== this.#generation)) this.#entries.delete(g);
    return true;
  }
}
