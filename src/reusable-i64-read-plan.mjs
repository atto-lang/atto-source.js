import {SelectableI64Future} from './selectable-i64-future.mjs';
import {Mailbox} from './actor-adt-mailbox-v1.mjs';
import {PolicyTimer} from './policy-timer-v1.mjs';
import {SelectContinuationFence} from './select-continuation-fence.mjs';
import {SelectArbiter} from './select-runtime.mjs';
import {SelectableI64Channel} from './selectable-i64-channel.mjs';

const engines = new WeakMap();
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
    engines.set(this,this.#engine);
    this.#engine.publish(copy.map(source => ({kind:'read',source})), null, 0);
  }

  get size() { return this.#engine.size; }
  get pending() { return this.#engine.pending; }
  select() { return this.#engine.select(); }
  trySelect() { return this.#engine.trySelect(); }
}

/**
 * Single-isolate host plan. put adds or replaces in insertion order.
 * select() pins an immutable snapshot. selectLive() follows edits and can
 * wait across empty generations. Its original cancellation handle remains
 * valid. A failed admission leaves all live and snapshot waits untouched.
 */
export class DynamicI64ReadPlan {
  #engine;
  #entries = new Map();
  #version = 0;

  constructor(maxPending = PENDING_LIMIT) {
    this.#engine = new ReadEngine(maxPending);
    engines.set(this,this.#engine);
  }

  get size() { return this.#entries.size; }
  get version() { return this.#version; }
  get pending() { return this.#engine.pending; }
  keys() { return Array.from(this.#entries.keys()); }
  select() { return this.#engine.select(); }
  trySelect() { return this.#engine.trySelect(); }

  selectLive() { return this.#engine.select(true); }

  put(key, source) {
    requireChannel(source);
    this.#put(key, {kind:'read',source});
  }

  putMailbox(key, source) {
    mailboxReaders.call(source);
    if (Object.getPrototypeOf(source) !== Mailbox.prototype)
      throw new TypeError('concrete DATA mailbox required');
    this.#put(key, {kind:'mailbox',source});
  }

  putWrite(key, source, value) {
    requireChannel(source);
    if (typeof value !== 'bigint' || BigInt.asIntN(64,value) !== value)
      throw new TypeError('write requires signed i64');
    this.#put(key, {kind:'write',source,value});
  }

  // Includes I/O completion and cancellation signals represented by a
  // runtime Future. Losing a race only detaches this observer.
  putFuture(key, source) {
    futureStatus.call(source);
    if (Object.getPrototypeOf(source) !== SelectableI64Future.prototype)
      throw new TypeError('concrete i64 future required');
    this.#put(key, {kind:'future',source});
  }

  // Absolute monotonic milliseconds. Edits never extend a deadline.
  putDeadline(key, deadline) {
    if (typeof deadline !== 'bigint' || deadline < 0n || deadline >= 1n << 63n)
      throw new RangeError('invalid deadline');
    this.#put(key, {kind:'deadline',source:deadline});
  }

  #put(key, arm) {
    requireKey(key);
    if (this.#entries.size >= LIMIT && !this.#entries.has(key))
      throw new RangeError('read plan exceeds 256 channels');
    this.#publish(new Map(this.#entries).set(key, arm));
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
    const activate = this.#engine.publish([...next.values()], [...next.keys()], this.#version + 1);
    this.#entries = next;
    this.#version++;
    // Channel notifications may synchronously trigger another edit.
    activate();
  }
}

const mailboxReaders = Object.getOwnPropertyDescriptor(Mailbox.prototype,'pendingReaders').get;
const futureStatus = Object.getOwnPropertyDescriptor(SelectableI64Future.prototype,'status').get;
const clock = () => BigInt(Math.floor(performance.now()));

// The callback retains only this revocable binding. During reconfiguration
// unchanged sources keep their physical waiter and FIFO position.
function subscribe({kind,source}, version, index) {
  const binding = {owner:null};
  const wake = () => binding.owner?.poll();
  if (kind === 'deadline') {
    const timer = new PolicyTimer({clock});
    if (clock() < source)
      timer.arm({generation:version,version,registration:index+1,deadline:source},
        () => queueMicrotask(wake));
    binding.sub = timer;
  } else if (kind === 'mailbox') {
    binding.cell = {};
    binding.sub = source.subscribeReadable(wake);
  } else if (kind === 'future') {
    binding.cell = source.createResultCell();
    binding.sub = source.subscribeReady(wake);
  } else {
    binding.notifications = source.createNotificationBatch();
    binding.cell = kind === 'read' ? source.createReadCell() : source.createWriteCell();
    binding.sub = kind === 'read' ? source.subscribeReadable(wake) : source.subscribeWritable(wake);
  }
  return binding;
}

function commit({kind,source,value}, {sub,cell,notifications}) {
  switch (kind) {
    case 'deadline':
      if (clock() < source) return false;
      sub.close();
      return true;
    case 'mailbox':
      cell.result = source.poll();
      if (cell.result.kind === 'open_empty') return false;
      sub.close();
      return true;
    case 'future': return source.tryCommit(sub,cell);
    case 'write': return source.tryCommitWrite(sub,value,cell,notifications);
    case 'read': return source.tryCommitRead(sub,cell,notifications);
  }
}

function outcome(kind, cell) {
  switch (kind) {
    case 'deadline': return {kind:'timeout'};
    case 'mailbox': return cell.result;
    case 'write': return {kind:cell.closed ? 'closed' : 'written'};
    case 'future':
      if (cell.status === 'failed') return {kind:'failed',error:cell.error};
      if (cell.status === 'cancelled') return {kind:'future_cancelled'};
      return {kind:'value',value:cell.value};
    case 'read': return cell.eof ? {kind:'eof'} : {kind:'value',value:cell.value};
  }
}

class ReadEngine {
  #generation = {arms:[],keys:[],version:0,cursor:0};
  #live = new Set();
  #pending = 0;
  #maxPending;

  constructor(maxPending) {
    if (!Number.isSafeInteger(maxPending) || maxPending < 1 || maxPending > PENDING_LIMIT)
      throw new RangeError('read plan pending limit must be 1..64');
    this.#maxPending = maxPending;
  }

  get size() { return this.#generation.arms.length; }
  get pending() { return this.#pending; }

  publish(arms, keys, version) {
    const generation = {arms,keys,version,cursor:this.#generation.cursor};
    const staged = [];
    try {
      for (const wait of this.#live) staged.push(this.#stage(wait,generation));
    } catch (error) {
      for (const stage of staged) stage.retire();
      throw error;
    }
    this.#generation = generation;
    for (const stage of staged) stage.install();
    return () => { for (const stage of staged) stage.poll(); };
  }

  trySelect() {
    const wait = this.#begin(false,null);
    if (wait.result === null) { wait.cancel(); return null; }
    return wait.result;
  }

  select(live = false) {
    let resolve;
    const future = new Promise(r => { resolve = r; });
    const cancel = this.start(live,resolve);
    return Object.freeze({future,cancel});
  }

  start(live, deliver) {
    const handle = cancellationHandle();
    const wait = this.#begin(live,receipt => {
      handle.delegate = null;
      deliver(receipt);
    });
    if (wait.result === null) handle.delegate = wait.cancel;
    return handle.cancel;
  }

  #begin(live, deliver) {
    if (this.#pending >= this.#maxPending)
      throw new RangeError('read plan pending capacity exhausted');
    if (!live && !this.size) throw new RangeError('cannot select from an empty read plan');
    const wait = {current:null,result:null};
    wait.finish = receipt => {
      wait.result = Object.freeze(receipt);
      wait.current = null;
      this.#live.delete(wait);
      this.#pending--;
      if (deliver) deliver(wait.result);
    };
    wait.cancel = () => {
      if (!wait.current) return false;
      wait.current.retire();
      wait.finish({kind:'cancelled'});
      return true;
    };
    const stage = this.#stage(wait,this.#generation);
    this.#pending++;
    if (live) this.#live.add(wait);
    stage.install();
    stage.poll();
    return wait;
  }

  #stage(wait,generation) {
    const {arms,keys,version} = generation;
    const arbiter = new SelectArbiter(Math.max(1,arms.length));
    let previous = wait.current;
    const slots = [];
    const stage = {
      slots,
      retire: () => arbiter.cancel(),
      install() {
        for (const slot of slots) slot.binding.owner = stage;
        wait.current = stage;
        previous?.retire();
        previous = null;
        available.clear();
      },
      poll() {
        if (wait.current !== stage) return;
        for (let n=0; n<slots.length; n++) {
          const index = (generation.cursor+n) % slots.length;
          const {reg,arm,binding} = slots[index];
          if (!reg.tryWin(() => commit(arm,binding))) continue;
          binding.owner = null;
          generation.cursor = (index+1) % slots.length;
          const receipt = {...outcome(arm.kind,binding.cell),index};
          if (keys !== null) Object.assign(receipt,{key:keys[index],version});
          wait.finish(receipt);
          binding.notifications?.dispatch();
          return;
        }
      }
    };
    // Match by physical subscription type and endpoint, including aliases.
    // Staged revokers leave borrowed registrations alone until ownership moves.
    const available = new Set(previous?.slots);
    try {
      for (const [index,arm] of arms.entries()) {
        const reg = arbiter.registerCase(index);
        let binding;
        for (const old of available) {
          if (old.arm.kind === arm.kind && old.arm.source === arm.source) {
            binding = old.binding;
            available.delete(old);
            break;
          }
        }
        binding ??= subscribe(arm,version,index);
        slots.push({arm,binding,reg});
        reg.arm(() => {
          if (binding.owner !== null && binding.owner !== stage) return;
          binding.owner = null;
          binding.sub.close();
        });
      }
    } catch (error) {
      stage.retire();
      throw error;
    }
    return stage;
  }
}

function cancellationHandle() {
  const handle = {delegate: null, cancel: () => handle.delegate?.() ?? false};
  return handle;
}

// Trusted actor lane. Reserve a continuation before consuming any input.
// Producers enqueue only. The owning scheduler invokes runOne on its turn.
export class SelectLane {
  #fence;
  #waiting = new Set();
  #ready = [];

  #wake;
  #scheduled = false;

  constructor(maxTickets = PENDING_LIMIT, wake = null) {
    if (wake !== null && typeof wake !== 'function') throw new TypeError('scheduler wake required');
    this.#wake = wake;
    this.#fence = new SelectContinuationFence({maxTickets});
  }

  get ready() { return this.#ready.length; }
  get pending() { return this.#waiting.size; }
  get retired() { return this.#fence.retirementReady; }

  park(plan, resume, live = false) {
    const engine = engines.get(plan);
    if (!engine || typeof resume !== 'function' || typeof live !== 'boolean' ||
        (live && !(plan instanceof DynamicI64ReadPlan)))
      throw new TypeError('expected a plan, continuation and valid wait mode');
    const ticket = this.#fence.register();
    const item = {ticket,resume};
    this.#waiting.add(item);
    try {
      const cancel = engine.start(live, receipt => {
        this.#waiting.delete(item);
        if (ticket.active) {
          this.#ready.push({ticket,resume,receipt});
          this.#schedule();
        }
      });
      if (this.#waiting.has(item)) item.cancel = cancel;
      return cancel;
    } catch (error) {
      this.#waiting.delete(item);
      ticket.close();
      throw error;
    }
  }

  // At most one advisory wake is outstanding. A busy actor is signalled
  // after its lease exits, even if that turn throws.
  #schedule() {
    if (!this.#wake || this.#scheduled || this.#fence.executing || !this.ready) return;
    this.#scheduled = true;
    queueMicrotask(() => {
      this.#scheduled = false;
      if (this.ready && !this.#fence.executing) this.#wake();
    });
  }

  async runOne() {
    if (this.#fence.executing || !this.ready) return false;
    const {ticket,resume,receipt} = this.#ready.shift();
    try {
      return await this.#fence.tryInvoke(ticket, () => resume(receipt));
    } finally {
      this.#schedule();
    }
  }

  #discard() {
    this.#ready.length = 0;
    for (const item of this.#waiting) item.cancel();
  }

  restart() {
    if (!this.#fence.advance(this.#fence.generation)) return false;
    this.#discard();
    return true;
  }

  close() {
    if (!this.#fence.close()) return false;
    this.#discard();
    return true;
  }
}
