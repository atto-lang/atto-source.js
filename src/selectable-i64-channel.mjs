import {normalizeSelectFailure} from './select-failure.mjs';

const RENDEZVOUS = Symbol("rendezvous");
const MAX_CHANNEL_CAPACITY = 1_048_576;
const MAX_WAITER_LIMIT = 4096;
const I64_MIN = -(1n << 63n);
const I64_MAX = (1n << 63n) - 1n;

function requireI64(value) {
  if (typeof value !== 'bigint' || value < I64_MIN || value > I64_MAX)
    throw new TypeError('selectable i64 channel requires signed i64 BigInt');
}

class ReadCell {
  value = 0n;
  hasValue = false;
  eof = false;

  _setValue(value) {
    this.value = value;
    this.hasValue = true;
    this.eof = false;
  }

  _setEof() {
    this.value = 0n;
    this.hasValue = false;
    this.eof = true;
  }

  reset() {
    this.value = 0n;
    this.hasValue = false;
    this.eof = false;
  }
}

class WriteCell {
  written = false;
  closed = false;

  _setWritten() {
    this.written = true;
    this.closed = false;
  }

  _setClosed() {
    this.written = false;
    this.closed = true;
  }

  reset() {
    this.written = false;
    this.closed = false;
  }
}

class ChannelSubscription {
  #owner;
  #kind;
  #index;
  #id;

  constructor(owner, kind, index, id) {
    this.#owner = owner;
    this.#kind = kind;
    this.#index = index;
    this.#id = id;
  }

  get active() {
    return this.#owner._matches(
      this, this.#kind, this.#index, this.#id);
  }

  close() {
    return this.#owner._close(
      this, this.#kind, this.#index, this.#id);
  }

  _identity() {
    return {
      owner: this.#owner,
      kind: this.#kind,
      index: this.#index,
      id: this.#id
    };
  }
}

class NotificationBatch {
  #owner;
  #callbacks;
  #subscriptions;
  #count = 0;

  constructor(owner, capacity) {
    this.#owner = owner;
    this.#callbacks = new Array(capacity).fill(null);
    this.#subscriptions = new Array(capacity).fill(null);
  }

  get size() { return this.#count; }

  _requireOwner(owner) {
    if (this.#owner !== owner)
      throw new Error('notification batch belongs to another channel');
    if (this.#count !== 0)
      throw new Error('channel notification batch must be empty');
  }

  _add(callback, subscription) {
    if (this.#count >= this.#callbacks.length)
      throw new Error('channel notification batch overflow');
    this.#callbacks[this.#count] = callback;
    this.#subscriptions[this.#count] = subscription;
    this.#count++;
  }

  dispatch() {
    let firstFailure = null;
    for (let i=0;i<this.#count;i++) {
      const callback=this.#callbacks[i];
      const subscription=this.#subscriptions[i];
      this.#callbacks[i]=null;
      this.#subscriptions[i]=null;
      try {
        if (callback !== null && subscription !== null)
          callback(subscription);
      } catch (error) {
        firstFailure ??=
          normalizeSelectFailure(error);
      }
    }
    this.#count=0;
    if (firstFailure !== null)
      this.#owner._recordNotificationFailure(firstFailure);
  }
}

/**
 * Runtime-only bounded signed-i64 channel with revocable readiness
 * subscriptions. This is not source Channel<T> support.
 *
 * Read readiness includes terminal EOF. Write readiness includes terminal
 * closed-channel failure. That keeps a select arm from hanging forever when a
 * channel closes while it is registered. Buffered values drain before EOF.
 *
 * JavaScript has no lock to hold here, but the same transaction boundary as
 * LLVM/.NET is preserved: readiness callbacks are advisory; buffer mutation
 * occurs only inside a SelectArbiter conditional commit; captured
 * notifications dispatch only after the select commit returns.
 */
export class SelectableI64Channel {
  #values;
  #head = 0;
  #tail = 0;
  #count = 0;
  #readers;
  #writers;
  #nextWaiterId = 1;
  #notificationFailure = null;
  #closed = false;

  // Explicit opt-in. Raw ring probes cannot arbitrate a remote wait.
  static rendezvous(options) { return new SelectableI64Channel(RENDEZVOUS,options); }

  constructor(capacity, options={}) {
    // Never execute a caller getter while selecting an admission quota.
    if (options===null || typeof options!=="object" || Array.isArray(options))
      throw new TypeError("channel options must be a plain data record");
    const proto=Object.getPrototypeOf(options);
    if (proto!==Object.prototype && proto!==null)
      throw new TypeError("channel options must be a plain data record");
    const keys=Reflect.ownKeys(options);
    if (keys.some(key=>key!=="maxWaiters"))
      throw new TypeError("unknown channel option");
    const limit=Object.getOwnPropertyDescriptor(options,"maxWaiters");
    if (limit && (!limit.enumerable || !Object.hasOwn(limit,"value")))
      throw new TypeError("channel options require own data fields");
    const maxWaiters=limit?.value===undefined?64:limit.value;
    if (capacity===RENDEZVOUS) capacity=0;
    else if (!Number.isSafeInteger(capacity) ||
        capacity < 1 || capacity > MAX_CHANNEL_CAPACITY)
      throw new RangeError(
        'channel capacity must be an integer in 1..'+MAX_CHANNEL_CAPACITY);
    if (!Number.isSafeInteger(maxWaiters) ||
        maxWaiters < 1 || maxWaiters > MAX_WAITER_LIMIT)
      throw new RangeError(
        'channel maxWaiters must be an integer in 1..'+MAX_WAITER_LIMIT);
    this.#values=new Array(capacity).fill(0n);
    this.#readers=Array.from(
      {length:maxWaiters},()=>({id:0,active:false,notify:null}));
    this.#writers=Array.from(
      {length:maxWaiters},()=>({id:0,active:false,notify:null}));
  }

  get capacity() { return this.#values.length; }
  get size() { return this.#count; }
  get closed() { return this.#closed; }
  get pendingReaders() { return this.#activeCount(this.#readers); }
  get pendingWriters() { return this.#activeCount(this.#writers); }
  get notificationFailure() { return this.#notificationFailure; }

  createNotificationBatch() {
    return new NotificationBatch(this,this.#readers.length);
  }

  createReadCell() {
    return new ReadCell();
  }

  createWriteCell() {
    return new WriteCell();
  }

  subscribeReadable(notify) {
    return this.#subscribe('read',notify);
  }

  subscribeWritable(notify) {
    return this.#subscribe('write',notify);
  }

  close() {
    if (this.#closed) return false;

    const readers=this.createNotificationBatch();
    const writers=this.createNotificationBatch();
    this.#capture(this.#readers,'read',readers);
    this.#capture(this.#writers,'write',writers);
    this.#closed=true;
    readers.dispatch();
    writers.dispatch();
    return true;
  }

  tryCommitRead(subscription, readCell, notifications) {
    if (!(readCell instanceof ReadCell))
      throw new TypeError('readCell must come from createReadCell()');
    readCell.reset();
    if (!(notifications instanceof NotificationBatch))
      throw new TypeError(
        'notifications must come from createNotificationBatch()');
    notifications._requireOwner(this);

    const identity=subscription?._identity?.();
    if (!identity || !this._matches(
        subscription,'read',identity.index,identity.id))
      return false;

    if (this.#count===0) {
      if (!this.#closed) return false;
      this.#closeSlot(this.#readers[identity.index]);
      readCell._setEof();
      return true;
    }

    if (this.#closed && this.#count===1)
      this.#capture(this.#readers,'read',notifications);
    else
      this.#capture(this.#writers,'write',notifications);

    const value=this.#values[this.#head];
    this.#head=(this.#head+1)%this.#values.length;
    this.#count--;
    this.#closeSlot(this.#readers[identity.index]);
    readCell._setValue(value);
    return true;
  }

  tryCommitWrite(subscription, value, writeCell, notifications) {
    requireI64(value);
    if (!(writeCell instanceof WriteCell))
      throw new TypeError('writeCell must come from createWriteCell()');
    writeCell.reset();
    if (!(notifications instanceof NotificationBatch))
      throw new TypeError(
        'notifications must come from createNotificationBatch()');
    notifications._requireOwner(this);

    const identity=subscription?._identity?.();
    if (!identity || !this._matches(
        subscription,'write',identity.index,identity.id))
      return false;

    if (this.#closed) {
      this.#closeSlot(this.#writers[identity.index]);
      writeCell._setClosed();
      return true;
    }
    if (this.#count===this.#values.length) return false;

    this.#capture(this.#readers,'read',notifications);
    this.#values[this.#tail]=value;
    this.#tail=(this.#tail+1)%this.#values.length;
    this.#count++;
    this.#closeSlot(this.#writers[identity.index]);
    writeCell._setWritten();
    return true;
  }

  tryWrite(value) {
    requireI64(value);
    if (this.#closed || this.#count===this.#values.length) return false;

    const notifications=this.createNotificationBatch();
    this.#capture(this.#readers,'read',notifications);
    this.#values[this.#tail]=value;
    this.#tail=(this.#tail+1)%this.#values.length;
    this.#count++;
    notifications.dispatch();
    return true;
  }

  // Trusted single-isolate immediate combination, called only within an
  // owning select commit. No registration, guest callback, or await.
  // The caller must publish the returned receipt after its policy commit.
  // EOF never fabricates a payload or satisfies a quorum.
  static tryReadCombinationDeferred(channels, quorum) {
    if (!Array.isArray(channels) || channels.length < 1 || channels.length > 64 ||
        !Number.isSafeInteger(quorum) || quorum < 1 || quorum > channels.length)
      throw new RangeError('invalid combination arity or quorum');
    const seen = new Set(), endpoints = [];
    for (let i=0;i<channels.length;i++) {
      const d = Object.getOwnPropertyDescriptor(channels,i);
      if (!d || !Object.hasOwn(d,'value') || !d.value ||
          !(#values in d.value) || seen.has(d.value))
        throw new TypeError('distinct channel identities required');
      if (!d.value.#values.length) throw new TypeError('unbuffered compound group');
      seen.add(d.value); endpoints.push(d.value);
    }
    const chosen = [];
    let possible = 0;
    for (let i=0;i<endpoints.length;i++) {
      const c=endpoints[i];
      if (c.#count>0 || !c.#closed) possible++;
      if (c.#count>0 && chosen.length<quorum) chosen.push(i);
    }
    if (chosen.length!==quorum)
      return {kind:possible<quorum?'exhausted':'miss',values:[]};
    // Allocate payloads and capture *all* notifications before any mutation.
    // The trusted lane runs synchronously; no external code runs in this span.
    const batches=[], values=[];
    for(const i of chosen) {
      const c=endpoints[i], batch=new NotificationBatch(c,c.#readers.length);
      if(c.#closed && c.#count===1)c.#capture(c.#readers,'read',batch);
      else c.#capture(c.#writers,'write',batch);
      batches.push(batch); values.push(Object.freeze({index:i,value:c.#values[c.#head]}));
    }
    let published=false;
    const receipt=Object.freeze({kind:'value',values:Object.freeze(values),publish(){
      if(published)return false;
      published=true;
      for(const batch of batches)batch.dispatch();
      return true;
    }});
    for(const i of chosen) {
      const c=endpoints[i];
      c.#head=(c.#head+1)%c.#values.length;
      c.#count--;
    }
    return receipt;
  }

  // Trusted single-isolate transfer of exactly one signed i64.
  // No registration, suspension, or guest callback in the commit region.
  // Source consumption and destination admission share one atomic JS turn.
  // A caller must publish the receipt after its own operation commit.
  static tryTransferDeferred(source, destination) {
    if (!source || !destination ||
        typeof source !== 'object' || typeof destination !== 'object' ||
        !(#values in source) || !(#values in destination) || source === destination)
      throw new TypeError('distinct channel identities required');
    if (source.#count === 0 && source.#closed)
      return Object.freeze({kind:'source_eof'});
    if (destination.#closed)
      return Object.freeze({kind:'destination_closed'});
    if (source.#count === 0)
      return Object.freeze({kind:'source_empty'});
    if (destination.#count === destination.#values.length)
      return Object.freeze({kind:'destination_full'});

    // Allocate and capture both notification batches before mutating either ring.
    const sourceBatch = new NotificationBatch(source,source.#readers.length);
    const destinationBatch = new NotificationBatch(destination,destination.#readers.length);
    if (source.#closed && source.#count === 1)
      source.#capture(source.#readers,'read',sourceBatch);
    else
      source.#capture(source.#writers,'write',sourceBatch);
    destination.#capture(destination.#readers,'read',destinationBatch);
    let published = false;
    const receipt = Object.freeze({kind:'transferred',publish(){
      if (published) return false;
      published = true;
      sourceBatch.dispatch();
      destinationBatch.dispatch();
      return true;
    }});

    destination.#values[destination.#tail] = source.#values[source.#head];
    destination.#tail = (destination.#tail+1)%destination.#values.length;
    destination.#count++;
    source.#head = (source.#head+1)%source.#values.length;
    source.#count--;
    return receipt;
  }

  tryRead() {
    if (this.#count===0)
      return {ok:false,eof:this.#closed,value:0n};

    const result={ok:true,eof:false,value:0n};
    const notifications=this.createNotificationBatch();
    if (this.#closed && this.#count===1)
      this.#capture(this.#readers,'read',notifications);
    else
      this.#capture(this.#writers,'write',notifications);
    result.value=this.#values[this.#head];
    this.#head=(this.#head+1)%this.#values.length;
    this.#count--;
    notifications.dispatch();
    return result;
  }

  _matches(subscription,kind,index,id) {
    if (!(subscription instanceof ChannelSubscription) ||
        !Number.isSafeInteger(index) || index<0)
      return false;
    const identity=subscription._identity();
    if (identity.owner!==this || identity.kind!==kind ||
        identity.index!==index || identity.id!==id)
      return false;
    const waiters=kind==='read'?this.#readers:this.#writers;
    if (index>=waiters.length) return false;
    const waiter=waiters[index];
    return waiter.active && waiter.id===id;
  }

  _close(subscription,kind,index,id) {
    if (!this._matches(subscription,kind,index,id)) return false;
    const waiters=kind==='read'?this.#readers:this.#writers;
    this.#closeSlot(waiters[index]);
    return true;
  }

  _recordNotificationFailure(error) {
    this.#notificationFailure ??=
      normalizeSelectFailure(error);
  }

  #subscribe(kind,notify) {
    if (typeof notify!=='function')
      throw new TypeError('channel readiness callback must be a function');
    const waiters=kind==='read'?this.#readers:this.#writers;
    const index=waiters.findIndex(waiter=>!waiter.active);
    if (index<0)
      throw new Error('channel select waiter capacity exhausted');
    if (!Number.isSafeInteger(this.#nextWaiterId) ||
        this.#nextWaiterId>=Number.MAX_SAFE_INTEGER)
      throw new Error('channel select waiter identity exhausted');

    const id=this.#nextWaiterId++;
    const subscription=new ChannelSubscription(this,kind,index,id);
    const waiter=waiters[index];
    waiter.id=id;
    waiter.active=true;
    waiter.notify=notify;

    const ready=kind==='read'
      ? this.#count!==0 || this.#closed
      : this.#count!==this.#values.length || this.#closed;
    if (ready) {
      try {
        notify(subscription);
      } catch (error) {
        subscription.close();
        throw error;
      }
    }
    return subscription;
  }

  #capture(waiters,kind,notifications) {
    notifications._requireOwner(this);
    // Slot reuse must not promote a younger waiter ahead of an older one.
    // Capture is advisory; FIFO notification order is not a commit grant.
    const indices=[];
    for(let index=0;index<waiters.length;index++) {
      const waiter=waiters[index];
      if(waiter.active&&waiter.notify!==null)indices.push(index);
    }
    indices.sort((a,b)=>waiters[a].id-waiters[b].id);
    for(const index of indices) {
      const waiter=waiters[index];
      notifications._add(
        waiter.notify,
        new ChannelSubscription(this,kind,index,waiter.id)
      );
    }
  }

  #closeSlot(waiter) {
    waiter.active=false;
    waiter.notify=null;
  }

  #activeCount(waiters) {
    let count=0;
    for(const waiter of waiters)if(waiter.active)count++;
    return count;
  }
}
