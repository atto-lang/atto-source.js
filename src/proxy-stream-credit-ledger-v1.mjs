const U64_MAX = (1n << 64n) - 1n;
const BUDGET_MAX = (1n << 63n) - 1n;
const u64 = v => typeof v === 'bigint' && v >= 0n && v <= U64_MAX;

// Trusted, single-isolate host ledger. Handles must never be decoded from wire
// fields. Authentication, receiver consumption and physical disposal are
// caller obligations. Not a guest intrinsic or a physical memory quota.
export class ProxyStreamCreditLedgerV1 {
  #maxStreams;
  #maxBytes;
  #used = 0n;
  #physicalBytes = 0n;
  #poisoned = false;
  #streams = new Map();
  #physical = new Map();
  #ids = [new Map(), new Map()];
  constructor(maxStreams, maxBytes) {
    if (!Number.isInteger(maxStreams) || maxStreams < 1 || maxStreams > 65536 ||
        !u64(maxBytes) || maxBytes > BUDGET_MAX) throw new RangeError('credit limits');
    this.#maxStreams = maxStreams;
    this.#maxBytes = maxBytes;
  }
  get outstanding() { return this.#used; }
  get physicalBytes() { return this.#physicalBytes; }
  get size() { return this.#streams.size; }
  open(direction, id, window) {
    if (this.#poisoned || (direction !== 0 && direction !== 1) || !u64(id) || id === 0n ||
        !u64(window) || window > this.#maxBytes || this.#streams.size >= this.#maxStreams ||
        this.#ids[direction].has(id)) return null;
    const handle = Object.freeze(Object.create(null));
    this.#streams.set(handle, { direction, id, window, sent: 0n, acked: 0n, closing: false, pins: 0 });
    this.#ids[direction].set(id, handle);
    return handle;
  }
  reserve(handle, n) {
    const s = this.#streams.get(handle);
    if (!s || this.#poisoned || s.closing || !u64(n) || n === 0n || n > s.window - (s.sent - s.acked) ||
        n > this.#maxBytes - this.#used || n > U64_MAX - s.sent) return false;
    s.sent += n;
    this.#used += n;
    return true;
  }
  ack(handle, offset) {
    const s = this.#streams.get(handle);
    if (!s || this.#poisoned || s.closing || !u64(offset) || offset < s.acked || offset > s.sent) return false;
    this.#used -= offset - s.acked;
    s.acked = offset;
    return true;
  }
  beginClose(handle) {
    const s = this.#streams.get(handle);
    if (!s) return false;
    s.closing = true;
    return true;
  }
  pinPhysical(handle) {
    const s = this.#streams.get(handle);
    if (!s || this.#poisoned || s.closing || this.#physical.size >= 65536) return null;
    const pin = Object.freeze(Object.create(null));
    this.#physical.set(pin, {s, bytes: 0n});
    s.pins++;
    return pin;
  }
  // Atomically charge and pin before dispatch in this single isolate.
  admitSend(handle, n) {
    const s = this.#streams.get(handle);
    if (!s || this.#poisoned || s.closing || !u64(n) || n === 0n || n > s.window - (s.sent - s.acked) ||
        n > this.#maxBytes - this.#used || n > this.#maxBytes - this.#physicalBytes || n > U64_MAX - s.sent || this.#physical.size >= 65536) return null;
    const sent = s.sent + n, used = this.#used + n;
    const pin = Object.freeze(Object.create(null));
    this.#physical.set(pin, {s, bytes: n});
    s.pins++;
    s.sent = sent;
    this.#used = used;
    this.#physicalBytes += n;
    return pin;
  }
  settlePhysical(pin) {
    const r = this.#physical.get(pin);
    if (!r || r.bytes !== 0n) return false;
    this.#physical.delete(pin);
    r.s.pins--;
    return true;
  }
  // Trusted callback after payload ownership returns; no truthiness coercion.
  finishSend(pin, written, success) {
    const r = this.#physical.get(pin);
    if (!r || r.bytes === 0n || !u64(written) || written > r.bytes ||
        typeof success !== 'boolean' || (success && written !== r.bytes)) return false;
    if (!success) r.s.closing = true;
    this.#physicalBytes -= r.bytes;
    this.#physical.delete(pin);
    r.s.pins--;
    return true;
  }
  // Framing loss is terminal. No charge is released here.
  poisonSession() { this.#poisoned = true; }
  get isPoisoned() { return this.#poisoned; }
  finishFramedSend(pin, written, success) {
    if (!this.finishSend(pin, written, success)) return false;
    if (!success) this.poisonSession();
    return true;
  }
  // Trusted host invokes only after confirming the remaining payload is disposed.
  retireAfterDisposal(handle) {
    const s = this.#streams.get(handle);
    if (!s || (!s.closing && !this.#poisoned) || s.pins !== 0) return false;
    this.#used -= s.sent - s.acked;
    this.#ids[s.direction].delete(s.id);
    this.#streams.delete(handle);
    return true;
  }
}
