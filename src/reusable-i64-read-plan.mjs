import {SelectArbiter} from './select-runtime.mjs';
import {SelectableI64Channel} from './selectable-i64-channel.mjs';

const LIMIT = 256;
const PENDING_LIMIT = 64;

/**
 * Trusted, single-isolate host reference for immutable homogeneous i64 read
 * plans. Not a source compiler feature, not a cross-worker capability and
 * not a dynamic plan. Each invocation registers fresh subscriptions. FAIR
 * state belongs to this descriptor generation, not the invocation.
 */
export class ReusableI64ReadPlan {
  #channels;
  #cursor = 0;
  #pending = 0;
  #maxPending;

  constructor(channels, maxPending = PENDING_LIMIT) {
    if (!Array.isArray(channels) || channels.length < 1 || channels.length > LIMIT)
      throw new RangeError('read plan requires 1..256 channels');
    if (!Number.isSafeInteger(maxPending) || maxPending < 1 || maxPending > PENDING_LIMIT)
      throw new RangeError('read plan pending limit must be 1..64');
    const copy = [];
    for (let i = 0; i < channels.length; i++) {
      const d = Object.getOwnPropertyDescriptor(channels, String(i));
      if (!d || !Object.hasOwn(d, 'value') || !(d.value instanceof SelectableI64Channel) ||
          Object.getPrototypeOf(d.value) !== SelectableI64Channel.prototype)
        throw new TypeError('read plan requires dense own concrete channel entries');
      copy.push(d.value);
    }
    this.#channels = Object.freeze(copy);
    this.#maxPending = maxPending;
  }

  get size() { return this.#channels.length; }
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
    const invocation = this.#begin(resolve);
    return Object.freeze({future, cancel: invocation.cancel});
  }

  #begin(resolve) {
    if (this.#pending >= this.#maxPending)
      throw new RangeError('read plan pending capacity exhausted');
    const channels = this.#channels;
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
        const start = this.#cursor;
        for (let offset = 0; offset < slots.length; offset++) {
          const i = (start + offset) % slots.length;
          const slot = slots[i];
          const won = slot.reg.tryWin(() =>
            slot.channel.tryCommitRead(slot.sub, slot.cell, slot.notifications));
          if (!won) continue;
          // Winner is irrevocable; loser subscriptions have been revoked.
          // Update generation-local FAIR state before notifying other waiters.
          this.#cursor = (i + 1) % slots.length;
          result = Object.freeze(slot.cell.eof ? {kind:'eof', index:i} :
            {kind:'value', index:i, value:slot.cell.value});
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
