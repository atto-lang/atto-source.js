import {normalizeSelectFailure} from './select-failure.mjs';
import {ReadyPolicyState} from './ready-policy-state-v1.mjs';
import {SelectableI64Future} from './selectable-i64-future.mjs';
import {Mailbox} from './actor-adt-mailbox-v1.mjs';
import {PolicyTimer} from './policy-timer-v1.mjs';
import {SelectContinuationFence} from './select-continuation-fence.mjs';
import {SelectArbiter} from './select-runtime.mjs';
import {SelectableI64Channel} from './selectable-i64-channel.mjs';

const engines = new WeakMap();
// Waits, rather than staged bindings, preserve FIFO across live edits.
// A channel indexes only admitted peers in this isolate.
const offers = new WeakMap();
const capacity = Object.getOwnPropertyDescriptor(SelectableI64Channel.prototype,'capacity').get;
const closed = Object.getOwnPropertyDescriptor(SelectableI64Channel.prototype,'closed').get;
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
  get cleanupFailure() { return this.#engine.cleanupFailure; }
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
  get cleanupFailure() { return this.#engine.cleanupFailure; }
  keys() { return Array.from(this.#entries.keys()); }
  select() { return this.#engine.select(); }
  trySelect() { return this.#engine.trySelect(); }

  selectLive() { return this.#engine.select(true); }

  put(key, source) {
    requireChannel(source);
    this.#put(key, {kind:'read',source});
  }

  // One arm and one policy history, regardless of constituent count.
  putCombination(key, channels, mode, quorum, config = {}, projection = undefined) {
    if (projection!==undefined && typeof projection!=='function') throw TypeError('invalid projection');
    if (!Array.isArray(channels) || channels.length < 2 || channels.length > 64)
      throw new RangeError('combination requires 2..64 reads');
    const sources = [];
    for (let i=0; i<channels.length; i++) {
      const d = Object.getOwnPropertyDescriptor(channels,i);
      if (!d || !Object.hasOwn(d,'value')) throw new TypeError('dense channels required');
      requireChannel(d.value);
      if (sources.includes(d.value)) throw new TypeError('duplicate combination endpoint');
      sources.push(d.value);
    }
    if (mode === 'all' && quorum === undefined) quorum = sources.length;
    else if (mode === 'any' && quorum === undefined) quorum = 1;
    else if (mode !== 'quorum' || !Number.isSafeInteger(quorum) || quorum<1 || quorum>sources.length)
      throw new RangeError('invalid combination mode or quorum');
    const params = {rate:0n,period:0n,limit:0n,burst:0n,cooldown:0n};
    for (const k of Reflect.ownKeys(config)) {
      const d = Object.getOwnPropertyDescriptor(config,k);
      if (!Object.hasOwn(params,k) || !Object.hasOwn(d,'value')) throw new TypeError('invalid arm policy');
      params[k] = d.value;
    }
    const policy = new ReadyPolicyState(params,256);
    this.#put(key,{kind:'group',sources,quorum,mode,policy,projection,multi:sources.some(c=>capacity.call(c)===0)});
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
    arm.identity=Object.freeze({key});
    this.#publish(new Map(this.#entries).set(key, arm));
  }

  // Synchronous owner-lane batch. No registration occurs on the draft.
  edit(apply) {
    if (this.#engine.editing) throw Error('nested plan edit');
    let draft=new DynamicI64ReadPlan();
    draft.#entries=new Map(this.#entries);
    const editor=Object.create(null);
    let next;
    for (const method of ['put','putCombination','putMailbox','putWrite','putFuture',
                         'putDeadline','remove','removeArm','clear','enable','disable']) {
      editor[method]=(...args)=>{
        if (!draft) throw Error('expired plan editor');
        return draft[method](...args);
      };
    }
    this.#engine.editing=true;
    try {
      if (apply(Object.freeze(editor))!==undefined) throw TypeError('plan edit must return void');
      if (draft.version) next=draft.#entries;
    } finally {
      draft=null;
      this.#engine.editing=false;
    }
    if (!next) return false;
    this.#publish(next);
    return true;
  }

  armHandle(key) {
    requireKey(key);
    return this.#entries.get(key)?.identity ?? null;
  }
  removeArm(handle) {
    // Compare identity before reading anything from an untrusted argument.
    for (const [key,arm] of this.#entries)
      if (arm.identity===handle) return this.remove(key);
    return false;
  }
  contains(key) { requireKey(key); return this.#entries.has(key); }
  get hasDeadline() {
    for (const arm of this.#entries.values())
      if (!arm.paused && arm.kind==='deadline') return true;
    return false;
  }
  clear() {
    if (!this.size) return false;
    this.#publish(new Map());
    return true;
  }
  enable(key) { return this.#pause(key,false); }
  disable(key) { return this.#pause(key,true); }
  #pause(key,paused) {
    requireKey(key);
    const arm=this.#entries.get(key);
    if (!arm || Boolean(arm.paused)===paused) return false;
    this.#publish(new Map(this.#entries).set(key,{...arm,paused}));
    return true;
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
    if (this.#engine.editing) throw Error('mutate the draft only');
    if (this.#version === Number.MAX_SAFE_INTEGER)
      throw new RangeError('read plan version exhausted');
    let total = 0;
    for (const arm of next.values()) total += arm.sources?.length ?? 1;
    if (total > LIMIT) throw new RangeError('read plan exceeds 256 physical endpoints');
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
function subscribe({kind,source}, version, index, probe) {
  const binding = {owner:null};
  const wake = () => binding.owner?.poll();
  if (kind === 'deadline') {
    const timer = new PolicyTimer({clock});
    if (!probe && clock() < source)
      timer.arm({generation:version,version,registration:index+1,deadline:source},
        () => queueMicrotask(wake), error => binding.owner?.fail(error));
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
      return clock() >= source;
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

// Closed, drained channels cannot contribute to any later quorum. An
// exhausted group keeps its ordinal but must not reserve waiter capacity.
function unavailable(arm,gate) {
  if (gate.kind === 'exhausted') return true;
  let possible = 0;
  for (const source of arm.sources) {
    if ((!source.closed || source.size) && ++possible >= arm.quorum) return false;
  }
  return true;
}

class ReadEngine {
  cleanupFailure = null;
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
      for (const wait of this.#live) if (wait.current.pending()) staged.push(this.#stage(wait,generation));
    } catch (error) {
      for (const stage of staged) stage.retire();
      throw error;
    }
    this.#generation = generation;
    for (const stage of staged) stage.install();
    // Retiring an old timer may synchronously reenter a plan. Publish
    // every owner and its version before allowing any cleanup callback.
    return () => {
      for (const stage of staged) stage.releasePrevious();
      for (const stage of staged) stage.poll();
    };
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
    if (this.editing) throw Error('selection inside plan edit');
    if (this.#pending >= this.#maxPending)
      throw new RangeError('read plan pending capacity exhausted');
    if (!live && !this.#generation.arms.some(a=>!a.paused)) throw new RangeError('cannot select from an empty read plan');
    const wait = {live,current:null,result:null,probe:deliver===null};
    wait.detach = receipt => {
      for (const source of wait.current.endpoints) offers.get(source).delete(wait);
      wait.result = Object.freeze(receipt);
      wait.current = null;
      this.#live.delete(wait);
      this.#pending--;
    };
    wait.deliver = () => { if (deliver) deliver(wait.result); };
    wait.finish = receipt => {
      wait.detach(receipt);
      wait.deliver();
    };
    wait.cancel = () => {
      const stage=wait.current;
      if (!stage?.pending()) return false;
      wait.detach({kind:'cancelled'});
      stage.retire();
      wait.deliver();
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
    const slots = [], physical = [];
    const endpoints = new Set();
    const stage = {
      slots,endpoints,groups:new Set(),
      pending: () => wait.current===stage && arbiter.winner===null && !arbiter.cancelled,
      opposite(source,kind) {
        if (!stage.pending()) return;
        for (let n=0;n<slots.length;n++) {
          const slot=slots[(generation.cursor+n)%slots.length];
          if (slot.handoff && slot.arm.source===source && slot.arm.kind!==kind &&
              slot.parts[0].sub.active) return slot;
        }
      },
      // Find distinct sending invocations, preserving source ordinal priority.
      // A sender may offer several channels. An augmenting path can move an
      // earlier input to another sender rather than losing a feasible quorum.
      multi(slot,now,trigger) {
        const {arm,index,parts}=slot;
        const chosen=new Map();
        function assign(i,seen) {
          const source=arm.sources[i];
          if (closed.call(source) || !parts[i].sub.active) return false;
          // Prefer a free sender before displacing an earlier assignment.
          for (const displace of [false,true]) for (const sender of offers.get(source)) {
            if (chosen.has(sender)!==displace) continue;
            if (sender===wait || seen.has(sender)) continue;
            const owner=sender.current;
            const send=owner.opposite(source,'read');
            if (!send) continue;
            seen.add(sender);
            const old=chosen.get(sender);
            if (old && !assign(old.i,seen)) continue;
            chosen.set(sender,{i,owner,send});
            return true;
          }
          return false;
        }
        const queues=[];
        for (let i=0;i<parts.length && chosen.size+queues.length<arm.quorum;i++) {
          const source=arm.sources[i];
          if (!capacity.call(source)) assign(i,new Set());
          else if (channelSize.call(source) && parts[i].sub.active) queues.push(i);
        }
        if (chosen.size+queues.length!==arm.quorum || (trigger && !chosen.has(trigger))) return false;
        // The isolate cannot yield between this readiness check and the
        // queue commit. Notify newly writable endpoints only after cleanup.
        if (arm.policy.probe(now)!=='eligible') return false;
        const batch=queues.length ? SelectableI64Channel.tryReadCombinationDeferred(
          queues.map(i=>arm.sources[i]),queues.length) : null;
        if (batch && batch.kind!=='value') return false;
        const values=Array.from(chosen.values(),({i,send})=>Object.freeze({index:i,value:send.arm.value}));
        if (batch) for (const {index,value} of batch.values)
          values.push(Object.freeze({index:queues[index],value}));
        values.sort((a,b)=>a.index-b.index);
        const receipt={kind:'combination',mode:arm.mode,values:Object.freeze(values),index};
        if (arm.projection) receipt.projection=arm.projection;
        if (keys!==null) Object.assign(receipt,{key:keys[index],version});
        // No cleanup or delivery until every participant is terminal.
        if (!arm.policy.try_commit(now,true)) throw Error('policy commit invariant');
        for (const {owner,send} of chosen.values()) owner.claim(send);
        generation.cursor=(index+1)%slots.length;
        wait.detach(receipt);
        for (const {owner} of chosen.values()) owner.retire();
        stage.retire();
        for (const sender of chosen.keys()) sender.deliver();
        wait.deliver();
        batch?.publish();
        return true;
      },
      claim(slot,value) {
        const index=slot.index;
        const receipt=slot.arm.kind==='read' ? {kind:'value',value,index} : {kind:'written',index};
        if (keys!==null) Object.assign(receipt,{key:keys[index],version});
        generation.cursor=(index+1)%slots.length;
        wait.detach(receipt);
      },
      pair(slot) {
        const {source,kind}=slot.arm;
        if (!stage.pending() || closed.call(source) || !slot.parts[0].sub.active) return false;
        for (const peer of offers.get(source)) {
          if (peer===wait) continue;
          const other=peer.current;
          if (kind==='write' && other.groups.has(source)) {
            // Probe just this receiver's eligible arms. Never recursively
            // solicit a third plan through a sibling send.
            other.poll(source,wait);
            if (!stage.pending()) return true;
            continue;
          }
          const match=other.opposite(source,kind);
          if (!match) continue;
          const value=kind==='write' ? slot.arm.value : match.arm.value;
          // One synchronous owner turn. Detach both before any revoker,
          // timer cleanup or continuation can reenter and steal a side.
          other.claim(match,value);
          stage.claim(slot,value);
          other.retire();
          stage.retire();
          peer.deliver();
          wait.deliver();
          return true;
        }
        return false;
      },
      retire: () => arbiter.cancel(),
      fail(error) {
        if (!stage.pending()) return;
        wait.detach({kind:'failed',version,error:normalizeSelectFailure(error)});
        stage.retire();
        wait.deliver();
      },
      install() {
        if (previous) for (const source of previous.endpoints)
          if (!endpoints.has(source)) offers.get(source).delete(wait);
        for (const source of endpoints) {
          if (!offers.has(source)) offers.set(source,new Set());
          offers.get(source).add(wait);
        }
        for (const entry of physical) entry.binding.owner = stage;
        wait.current = stage;
        available.clear();
      },
      releasePrevious() {
        previous?.retire();
        previous = null;
      },
      poll(offered,trigger) {
        if (!stage.pending()) return;
        let exhausted = 0;
        const now = clock();
        // Check every group before committing a sibling. A bad deadline
        // cannot masquerade as an ordinary miss or spend a FAIR turn.
        for (const slot of slots) {
          if (slot.arm.paused) {
            if (!wait.live) exhausted++;
            continue;
          }
          if (slot.arm.kind !== 'group') continue;
          if (!slot.disabled) {
            const gate = slot.arm.policy.next_eligible(now);
            if (gate.kind === 'invalid' || gate.kind === 'out_of_range') {
              stage.fail(new RangeError('policy deadline '+gate.kind));
              return;
            }
            slot.gate = gate;
            if (unavailable(slot.arm,gate)) {
              slot.disabled = true;
              slot.retire();
            }
            // Late admission (another invocation used the shared credit)
            // is fallible and must finish before any commit callback.
            if (!slot.disabled && gate.kind === 'future' && !slot.timer.pending) {
              try { schedule(slot.timer,slot.index,gate.tick); }
              catch (error) { stage.fail(error); return; }
            }
          }
          if (slot.disabled) exhausted++;
        }
        for (let n=0; n<slots.length; n++) {
          const index = (generation.cursor+n) % slots.length;
          const slot = slots[index];
          if (slot.disabled) continue;
          const {reg,arm,parts} = slot;
          if (offered && !(arm.kind==='read' && arm.source===offered) &&
              !(arm.multi && arm.sources.includes(offered))) continue;
          if (arm.multi) {
            if (slot.gate.kind==='ready' && stage.multi(slot,now,trigger)) return;
            continue;
          }
          if (slot.handoff && stage.pair(slot)) return;
          const binding = parts[0];
          let group;
          if (!reg.tryWin(() => {
            if (arm.kind !== 'group') return commit(arm,binding);
            if (slot.gate.kind === 'future') return false;
            group = SelectableI64Channel.tryReadCombinationDeferred(arm.sources,arm.quorum);
            if (group.kind === 'exhausted') exhausted++;
            if (group.kind !== 'value') return false;
            // Same trusted turn and tick. No callback can intervene.
            if (!arm.policy.try_commit(now,true)) throw Error('policy commit invariant');
            return true;
          })) continue;
          slot.retire();
          generation.cursor = (index+1) % slots.length;
          const receipt = group ? {kind:'combination',mode:arm.mode,values:group.values,index}
            : {...outcome(arm.kind,binding.cell),index};
          // Capture the winning generation. Only the actor lane runs the projection.
          if (group && arm.projection) receipt.projection=arm.projection;
          if (keys !== null) Object.assign(receipt,{key:keys[index],version});
          wait.finish(receipt);
          if (group) group.publish();
          else binding.notifications?.dispatch();
          return;
        }
        if (slots.length && exhausted === slots.length) {
          wait.detach({kind:'exhausted',version});
          stage.retire();
          wait.deliver();
        }
      },
      physical
    };
    // Borrow unchanged physical subscriptions across regrouping. New
    // subscriptions stay inert until every live invocation has staged.
    const available = new Set(previous?.physical.filter(x => x.binding.owner === previous));
    function schedule(timer,index,deadline) {
      if (!wait.probe) timer.arm({generation:version,version,registration:index+1,deadline},
        () => queueMicrotask(stage.poll),stage.fail);
    }
    // Cleanup errors are observable but cannot strand siblings or erase
    // an irrevocable winner (e.g. a failing host clearTimeout).
    const release = ticket => {
      try { ticket.close(); }
      catch (error) { this.cleanupFailure ??= normalizeSelectFailure(error); }
    };
    function acquire(kind,source,index) {
      let binding;
      for (const old of available) {
        if (old.kind === kind && old.source === source) {
          binding = old.binding;
          available.delete(old);
          break;
        }
      }
      binding ??= subscribe({kind,source},version,index,wait.probe);
      physical.push({kind,source,binding});
      return binding;
    }
    try {
      for (const [index,arm] of arms.entries()) {
        const reg = arbiter.registerCase(index);
        const parts = [];
        const timer = arm.kind === 'group' ? new PolicyTimer({clock}) : null;
        const retire = () => {
          for (const binding of parts) {
            if (binding.owner !== null && binding.owner !== stage) continue;
            binding.owner = null;
            release(binding.sub);
          }
          if (timer) release(timer);
        };
        // Arm cleanup first so partial admission of a group is reversible.
        reg.arm(retire);
        if (arm.paused) {
          slots.push({index,arm,parts,reg,timer,retire,disabled:true});
          continue;
        }
        let disabled = false;
        if (arm.kind === 'group') {
          const gate = arm.policy.next_eligible(clock());
          disabled = gate.kind === 'exhausted' ||
            ((gate.kind === 'ready' || gate.kind === 'future') && unavailable(arm,gate));
          if (!disabled && gate.kind==='future') schedule(timer,index,gate.tick);
          if (!disabled) for (const source of arm.sources) {
            parts.push(acquire('read',source,index));
            if (arm.multi && !capacity.call(source)) { endpoints.add(source); stage.groups.add(source); }
          }
        } else parts.push(acquire(arm.kind,arm.source,index));
        const handoff=(arm.kind==='read' || arm.kind==='write') && !capacity.call(arm.source);
        if (handoff) endpoints.add(arm.source);
        slots.push({index,arm,parts,reg,timer,retire,disabled,handoff});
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
