import {SelectArbiter} from './select-runtime.mjs';
import {SelectableI64Channel} from './selectable-i64-channel.mjs';

const LIMIT = 256;
const PENDING_LIMIT = 64;

// Use the native private-field check before reading a possibly forged prototype.
const channelSize = Object.getOwnPropertyDescriptor(SelectableI64Channel.prototype, 'size').get;
function requireChannel(channel) {
  channelSize.call(channel);
  if (Object.getPrototypeOf(channel) !== SelectableI64Channel.prototype)
    throw new TypeError('read plan requires a concrete i64 channel');
}

function requireKey(key) {
  if (typeof key !== 'string' && !Number.isSafeInteger(key))
    throw new TypeError('read plan key must be a string or safe integer');
}

/** Immutable host plan. Existing ordinal-only receipts are unchanged. */
export class ReusableI64ReadPlan {
  #engine;

  constructor(channels, maxPending = PENDING_LIMIT) {
    if (!Array.isArray(channels) || channels.length < 1 || channels.length > LIMIT)
      throw new RangeError('read plan requires 1..256 channels');
    const copy = [];
    for (let i = 0; i < channels.length; i++) {
      const d = Object.getOwnPropertyDescriptor(channels, String(i));
      if (!d || !Object.hasOwn(d, 'value'))
        throw new TypeError('read plan requires dense own concrete channel entries');
      requireChannel(d.value);
      copy.push(d.value);
    }
    this.#engine = new ReadEngine(maxPending);
    this.#engine.publish(copy, null, 0);
  }

  get size() { return this.#engine.size; }
  get pending() { return this.#engine.pending; }
  select() { return this.#engine.select(); }
  trySelect() { return this.#engine.trySelect(); }
}

/**
 * Single-isolate host plan. put adds or replaces in insertion order.
 * A pending call keeps its original arms, keys and FAIR cursor. To change
 * an active wait, cancel it and check whether it already committed first.
 * An empty plan can be edited but cannot be selected.
 */
export class DynamicI64ReadPlan {
  #engine;
  #entries = new Map();
  #version = 0;

  constructor(maxPending = PENDING_LIMIT) {
    this.#engine = new ReadEngine(maxPending);
  }

  get size() { return this.#entries.size; }
  get version() { return this.#version; }
  get pending() { return this.#engine.pending; }
  keys() { return Array.from(this.#entries.keys()); }
  select() { return this.#engine.select(); }
  trySelect() { return this.#engine.trySelect(); }

  put(key, channel) {
    requireKey(key);
    requireChannel(channel);
    if (this.#entries.size >= LIMIT && !this.#entries.has(key))
      throw new RangeError('read plan exceeds 256 channels');
    this.#publish(new Map(this.#entries).set(key, channel));
  }

  remove(key) {
    requireKey(key);
    if (!this.#entries.has(key)) return false;
    const next = new Map(this.#entries);
    next.delete(key);
    this.#publish(next);
    return true;
  }

  #publish(next) {
    if (this.#version === Number.MAX_SAFE_INTEGER)
      throw new RangeError('read plan version exhausted');
    this.#engine.publish([...next.values()], [...next.keys()], this.#version + 1);
    this.#entries = next;
    this.#version++;
  }
}

// One admission budget spans all generations. Only the captured generation
// receives FAIR updates, including when an old subscription fires late.
class ReadEngine {
  #generation = null;
  #pending = 0;
  #maxPending;

  constructor(maxPending) {
    if (!Number.isSafeInteger(maxPending) || maxPending < 1 || maxPending > PENDING_LIMIT)
      throw new RangeError('read plan pending limit must be 1..64');
    this.#maxPending = maxPending;
  }

  publish(channels, keys, version) {
    this.#generation = {channels, keys, version, cursor: this.#generation?.cursor ?? 0};
  }

  get size() { return this.#generation?.channels.length ?? 0; }
  get pending() { return this.#pending; }

  /** Immediate non-consuming miss; no live registration escapes. */
  trySelect() {
    const invocation = this.#begin(null);
    if (invocation.result === null) invocation.cancel();
    return invocation.result;
  }

  /** Eagerly register; only awaiting the returned Promise suspends the caller.
   * Cancel resolves a distinct host-only terminal receipt; producer untouched.
   */
  select() {
    let resolve;
    const future = new Promise(r => { resolve = r; });
    // A retained receipt must not pin old descriptors and notification
    // buffers after settlement. Only retain the delegate while pending.
    const handle = cancellationHandle();
    const invocation = this.#begin(receipt => {
      handle.delegate = null;
      resolve(receipt);
    });
    if (invocation.result === null) handle.delegate = invocation.cancel;
    return Object.freeze({future, cancel: handle.cancel});
  }

  #begin(resolve) {
    if (this.#pending >= this.#maxPending)
      throw new RangeError('read plan pending capacity exhausted');
    if (!this.size) throw new RangeError('cannot select from an empty read plan');
    const generation = this.#generation;
    const {channels, keys, version} = generation;
    const arbiter = new SelectArbiter(channels.length);
    const slots = channels.map((channel, i) => ({
      channel,
      reg: arbiter.registerCase(i),
      sub: null,
      cell: channel.createReadCell(),
      notifications: channel.createNotificationBatch()
    }));
    let initializing = true, settled = false, polling = false;
    let result = null;
    this.#pending++;

    const finish = (receipt) => {
      if (settled) throw new Error('read plan double settlement');
      settled = true;
      this.#pending--;
      if (resolve !== null) resolve(receipt);
    };
    const cancel = () => {
      if (settled || !arbiter.cancel()) return false;
      finish(Object.freeze({kind:'cancelled'}));
      return true;
    };
    const poll = () => {
      if (initializing || settled || polling) return;
      polling = true;
      try {
        // Take the cursor at arbitration, not at invocation creation.
        const start = generation.cursor;
        for (let offset = 0; offset < slots.length; offset++) {
          const i = (start + offset) % slots.length;
          const slot = slots[i];
          const won = slot.reg.tryWin(() =>
            slot.channel.tryCommitRead(slot.sub, slot.cell, slot.notifications));
          if (!won) continue;
          // Winner is irrevocable; loser subscriptions have been revoked.
          // Update generation-local FAIR state before notifying other waiters.
          generation.cursor = (i + 1) % slots.length;
          result = Object.freeze(slot.cell.eof ? {kind:'eof', index:i} :
            {kind:'value', index:i, value:slot.cell.value});
          if (keys !== null)
            result = Object.freeze({...result, key: keys[i], version});
          finish(result);
          slot.notifications.dispatch();
          return;
        }
      } finally {
        polling = false;
      }
    };
    try {
      // All subscriptions must be admitted before any case can consume.
      // subscribeReadable may synchronously call poll while initializing.
      for (const slot of slots) {
        slot.sub = slot.channel.subscribeReadable(poll);
        slot.reg.arm(() => slot.sub.close());
      }
      initializing = false;
      poll();
    } catch (error) {
      // A partially admitted invocation must retire every admitted waiter
      // without changing cursor or consuming a value.
      if (!settled) cancel();
      throw error;
    }
    return {get result(){return result;}, cancel};
  }
}

function cancellationHandle() {
  const handle = {delegate: null, cancel: () => handle.delegate?.() ?? false};
  return handle;
}
