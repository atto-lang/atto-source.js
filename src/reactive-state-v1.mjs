// Declarative reactive state v1: fine-grained signals and a keyed list
// differ, independent of any renderer (DOM, AttoXP native widgets, TUI).
//
// Semantics (the contract other backends must match):
//  * signal(v): a mutable cell. Writes with Object.is-equal values are
//    no-ops, so nothing downstream re-runs.
//  * computed(fn): lazy and memoized. It re-evaluates only when read AND a
//    source version changed. If the new value is Object.is-equal to the old
//    one, its version does not advance (equality cutoff), so dependants and
//    effects do not re-run.
//  * Glitch-free: evaluation is pull-based in dependency order, so no
//    computed or effect ever observes a mix of old and new values from one
//    write or batch.
//  * effect(fn): runs once, then after any write/batch that changes a value
//    it read. Dependencies are re-tracked on every run (conditional reads
//    drop stale subscriptions). fn may return a cleanup, run before the next
//    run and on dispose. Effects run in creation order after the outermost
//    batch.
//  * Fail closed: a cycle (E_REACTIVE_CYCLE), a write inside computed
//    (E_REACTIVE_WRITE_IN_COMPUTED), or effects that keep re-triggering
//    beyond a bound (E_REACTIVE_EFFECT_LOOP) throw instead of hanging.

export class ReactiveError extends Error {
  constructor(code, message) {
    super(`${code}: ${message}`);
    this.code = code;
  }
}

const MAX_EFFECT_ROUNDS = 100;
// Each compiled call owns a scheduler, so a host batch or effect cannot
// defer guest work until after its scope has already been destroyed.
export function create_reactive_runtime({maxDepth = 128, maxVersion = Number.MAX_SAFE_INTEGER} = {}) {
  if (!Number.isSafeInteger(maxDepth) || maxDepth < 1 || maxDepth > 256 ||
      !Number.isSafeInteger(maxVersion) || maxVersion < 1)
    throw new RangeError('invalid reactive runtime limits');
  let refreshDepth = 0;
  let tracking = null; // node currently collecting dependencies
  let computing = 0; // depth of computed evaluation
  let batchDepth = 0;
  let flushing = false;
  let effectSeq = 0;
  const pending = new Set();
  // A scope can own subscriptions only in its scheduler. Weak registration
  // keeps the check independent of user properties and source lifetimes.
  const readableSources = new WeakSet();

  function track(node) {
    if (tracking && !tracking.sources.has(node)) tracking.sources.set(node, node.version);
  }

  function notify(node) {
    // Dirtiness can survive a failed refresh. Deduplicate per write, so the
    // next valid write still reaches every previously failed subscriber.
    const queue = new Set([node]);
    for (const current of queue) {
      for (const obs of current.observers) {
        if (obs.kind === 'effect') {
          if (!obs.disposed) pending.add(obs);
        } else {
          obs.notified = true;
          queue.add(obs);
        }
      }
    }
  }

  function unsubscribe(node) {
    for (const src of node.sources.keys()) src.observers.delete(node);
  }

  function runTracked(node, fn) {
    const prevSources = node.sources;
    node.sources = new Map();
    const prevTracking = tracking;
    tracking = node;
    try {
      return fn();
    } catch (error) {
      // A failed evaluation cannot acknowledge new versions or replace subscriptions.
      node.sources = prevSources;
      throw error;
    } finally {
      tracking = prevTracking;
      for (const src of prevSources.keys()) if (node.disposed || !node.sources.has(src)) src.observers.delete(node);
      if (!node.disposed) for (const src of node.sources.keys()) src.observers.add(node);
    }
  }

  // True if any source changed since `node` last ran (refreshing computeds first).
  function sourcesChanged(node) {
    for (const [src, seen] of node.sources) {
      if (src.kind === 'computed') refresh(src);
      if (src.version !== seen) return true;
    }
    return false;
  }

  function equality({equals = Object.is} = {}) {
    if (typeof equals !== 'function') throw new TypeError('expected equality function');
    if (equals === Object.is) return equals;
    return (before, after) => {
      computing++;
      try {
        const same = untracked(() => equals(before, after));
        if (typeof same !== 'boolean') {
          try { Promise.prototype.then.call(same, undefined, () => {}); } catch {}
          throw new TypeError('expected synchronous boolean equality');
        }
        return same;
      } finally { computing--; }
    };
  }

  function checkVersion(node) {
    if (node.version >= maxVersion)
      throw new ReactiveError('E_REACTIVE_VERSION', 'reactive version exhausted');
  }

  function refresh(c) {
    if (c.evaluating) throw new ReactiveError('E_REACTIVE_CYCLE', 'computed depends on itself');
    if (c.initialized && !c.notified) return;
    if (refreshDepth >= maxDepth)
      throw new ReactiveError('E_REACTIVE_DEPTH', 'computed dependency depth exhausted');
    refreshDepth++;
    c.evaluating = true;
    computing++;
    try {
      if (c.initialized && !sourcesChanged(c)) {
        c.notified = false;
        return;
      }
      // Perform every fallible check before accepting the new subscriptions.
      runTracked(c, () => {
        const evaluate = c.fn;
        const next = evaluate();
        if (!c.initialized || !c.same(c.value, next)) {
          checkVersion(c);
          c.value = next;
          c.version++;
        }
      });
      c.initialized = true;
      c.notified = false;
    } finally {
      computing--;
      c.evaluating = false;
      refreshDepth--;
    }
  }

  function flush() {
    if (flushing || batchDepth > 0) return;
    flushing = true;
    let firstFailure;
    let failed = false;
    try {
      for (let round = 0; pending.size > 0; round++) {
        if (round >= MAX_EFFECT_ROUNDS) {
          pending.clear();
          throw new ReactiveError('E_REACTIVE_EFFECT_LOOP', `effects re-triggered for more than ${MAX_EFFECT_ROUNDS} rounds`);
        }
        const batch = [...pending].sort((a, b) => a.seq - b.seq);
        pending.clear();
        for (const e of batch) {
          try {
            if (!e.disposed && sourcesChanged(e)) runEffect(e);
          } catch (error) {
            if (!failed) { firstFailure = error; failed = true; }
          }
        }
      }
      if (failed) throw firstFailure;
    } finally {
      flushing = false;
    }
  }

  function runEffect(e) {
    const cleanup = e.cleanup;
    e.cleanup = undefined;
    if (typeof cleanup === 'function') untracked(cleanup);
    if (e.disposed) return;
    const nextCleanup = runTracked(e, e.fn);
    if (e.disposed) {
      if (typeof nextCleanup === 'function') untracked(nextCleanup);
      return;
    }
    e.cleanup = nextCleanup;
    // Writes during an initial run or a newly tracked read must not be lost.
    if (sourcesChanged(e)) pending.add(e);
  }

  // The views restrict cell operations. Object payloads retain JS identity.
  function signal(initial, options) {
    const same = equality(options);
    const node = { kind: 'signal', value: initial, version: 0, observers: new Set() };
    function get() {
      track(node);
      return node.value;
    }
    function set(next) {
      if (computing > 0) throw new ReactiveError('E_REACTIVE_WRITE_IN_COMPUTED', 'computed values must be pure');
      if (same(node.value, next)) return;
      checkVersion(node);
      node.value = next;
      node.version++;
      notify(node);
      flush();
    }
    const read = Object.freeze({
      get, peek: () => node.value, version: () => node.version,
      subscribe(observer) {
        return effect(() => {
          const value = get();
          untracked(() => observer(value));
        });
      },
      wait_until: (predicate, options) => waitUntil(get, predicate, options),
    });
    const write = Object.freeze({ set });
    const handle = Object.freeze({
      ...read, set, read_only: () => read, write_only: () => write,
      update(f) {
        let next;
        computing++;
        try { next = f(node.value); }
        finally { computing--; }
        set(next);
      },
      replace(next) {
        const previous = node.value;
        set(next);
        return previous;
      },
    });
    readableSources.add(read);
    readableSources.add(handle);
    return handle;
  }

  // Registration and the first check share one synchronous turn. The initial
  // effect can settle before effect() returns its disposer.
  function waitUntil(get, predicate, { signal: abort } = {}) {
    return new Promise((resolve, reject) => {
      let stop;
      let done = false;
      const cancel = () => finish(reject, abort.reason);
      function finish(settle, value) {
        if (done) return;
        done = true;
        abort?.removeEventListener('abort', cancel);
        stop?.();
        settle(value);
      }
      if (abort?.aborted) return cancel();
      abort?.addEventListener('abort', cancel, { once: true });
      try {
        stop = registerEffect(() => {
          if (done) return;
          const value = get();
          try {
            let matches;
            computing++;
            try { matches = untracked(() => predicate(value)); }
            finally { computing--; }
            if (typeof matches !== 'boolean') {
              // An async predicate may already have returned a rejected promise.
              // Observe it without invoking a user-defined thenable.
              try { Promise.prototype.then.call(matches, undefined, () => {}); }
              catch { /* ordinary non-Promise result */ }
              throw new TypeError('expected synchronous boolean predicate');
            }
            if (matches) finish(resolve, value);
          } catch (error) {
            finish(reject, error);
          }
        }, true);
        if (done) stop();
      } catch (error) {
        finish(reject, error);
      }
    });
  }

  // Own subscriptions and outstanding waits for one component or actor turn owner.
  function reactive_scope() {
    return makeScope(null, 0);
  }

  function makeScope(parent, depth) {
    const owned = new Set();
    const controller = new AbortController();
    function check() {
      if (parent) parent.check();
      if (controller.signal.aborted) throw new ReactiveError('E_REACTIVE_DISPOSED', 'scope already disposed');
    }
    function localSource(source) {
      if (!readableSources.has(source))
        throw new ReactiveError('E_REACTIVE_OWNER', 'expected a local readable signal');
      return source;
    }
    const owner = {owned, check};
    function scopedEffect(fn) {
      check();
      return registerEffect(fn, false, owner);
    }
    const scope = Object.freeze({
      child() {
        check();
        if (computing) throw new ReactiveError('E_REACTIVE_EFFECT_IN_COMPUTED', 'cannot create a child during evaluation');
        if (depth >= 64) throw new ReactiveError('E_REACTIVE_DEPTH', 'scope nesting limit');
        const child = makeScope(owner, depth + 1);
        owned.add(child.dispose);
        return child;
      },
      effect: scopedEffect,
      subscribe(source, fn) {
        check();
        const local = localSource(source);
        return scopedEffect(() => {
          const value = local.get();
          untracked(() => fn(value));
        });
      },
      wait_until(source, predicate) {
        check();
        return localSource(source).wait_until(predicate, { signal: controller.signal });
      },
      dispose() {
        if (controller.signal.aborted) return;
        checkDisposal();
        parent?.owned.delete(scope.dispose);
        const failures = [];
        try {
          batch(() => {
            controller.abort();
            for (const dispose of [...owned].reverse()) {
              if (!owned.delete(dispose)) continue;
              try { dispose(); } catch (error) { failures.push(error); }
            }
          });
        } catch (error) { failures.push(error); }
        if (failures.length) throw new AggregateError(failures, 'reactive scope cleanup failed');
      },
    });
    return scope;
  }

  function computed(fn, options) {
    const node = {
      kind: 'computed', same: equality(options), fn, value: undefined, version: 0, initialized: false,
      notified: false, evaluating: false, sources: new Map(), observers: new Set(),
    };
    return Object.freeze({
      get() {
        refresh(node);
        track(node);
        return node.value;
      },
    });
  }

  function checkDisposal() {
    if (computing) throw new ReactiveError('E_REACTIVE_DISPOSE_IN_COMPUTED', 'cannot dispose in a pure computation');
  }

  function effect(fn) {
    return registerEffect(fn, false);
  }

  function registerEffect(fn, internalWait, owner = null) {
    if (computing) throw new ReactiveError('E_REACTIVE_EFFECT_IN_COMPUTED', 'cannot subscribe in a pure computation');
    if (effectSeq >= Number.MAX_SAFE_INTEGER)
      throw new ReactiveError('E_REACTIVE_SEQUENCE', 'effect registration sequence exhausted');
    const node = { kind: 'effect', fn, sources: new Map(), cleanup: undefined, disposed: false, seq: effectSeq++ };
    // Install the disposer before invoking user code. Initial callbacks
    // can synchronously close an ancestor or install nested effects.
    owner?.owned.add(dispose);
    batchDepth++;
    try {
      runEffect(node);
      batchDepth--;
      try { flush(); } catch (error) { batchDepth++; throw error; }
    } catch (error) {
      batchDepth--;
      owner?.owned.delete(dispose);
      node.disposed = true;
      pending.delete(node);
      unsubscribe(node);
      // Initial writes have already committed. Drain independent observers
      // even when setup or cleanup fails, preserving the original failure.
      const failures = [error];
      try { if (typeof node.cleanup === 'function') untracked(node.cleanup); }
      catch (cleanupError) { failures.push(cleanupError); }
      try { flush(); } catch (pendingError) { failures.push(pendingError); }
      if (failures.length > 1) throw new AggregateError(failures, 'reactive setup failed');
      throw error;
    }
    return dispose;
    function dispose() {
      if (node.disposed) return;
      // Abort may fire synchronously from a wait predicate. Only the private
      // waiter, which has no user cleanup, may detach during evaluation.
      if (!internalWait) checkDisposal();
      owner?.owned.delete(dispose);
      node.disposed = true;
      pending.delete(node);
      unsubscribe(node);
      const cleanup = node.cleanup;
      node.cleanup = undefined;
      node.sources.clear();
      node.fn = undefined;
      if (typeof cleanup === 'function') untracked(cleanup);
    }
  }

  /** Group writes: effects run once, after the outermost batch. */
  function batch(fn) {
    batchDepth++;
    try {
      return fn();
    } finally {
      batchDepth--;
      flush();
    }
  }

  /** Read without subscribing. */
  function untracked(fn) {
    const prev = tracking;
    tracking = null;
    try {
      return fn();
    } finally {
      tracking = prev;
    }
  }

  return Object.freeze({ signal, computed, effect, reactive_scope, batch, untracked });
}

export const { signal, computed, effect, reactive_scope, batch, untracked } = create_reactive_runtime();

// ---------------------------------------------------------------------------
// Keyed list reconciliation. Produces renderer-neutral ops that transform
// `oldKeys` into `newKeys` with the minimum number of moves: items on a
// longest increasing subsequence of old positions stay put.
//   {op:'remove', key}
//   {op:'insert', key, before}   // before: key or null (append)
//   {op:'move',   key, before}
// Ops apply in order to a live list (DOM/AttoXP child list semantics).
// ---------------------------------------------------------------------------

function lisIndices(seq) {
  const tails = [];
  const prev = new Array(seq.length).fill(-1);
  for (let i = 0; i < seq.length; i++) {
    if (seq[i] < 0) continue;
    let lo = 0, hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (seq[tails[mid]] < seq[i]) lo = mid + 1; else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  }
  const out = new Set();
  for (let k = tails.length ? tails[tails.length - 1] : -1; k >= 0; k = prev[k]) out.add(k);
  return out;
}

function assertUnique(keys, label) {
  const seen = new Set();
  for (const k of keys) {
    if (k === null) throw new ReactiveError('E_REACTIVE_NULL_KEY', 'null is reserved as the append anchor');
    if (seen.has(k)) throw new ReactiveError('E_REACTIVE_DUPLICATE_KEY', `duplicate key ${String(k)} in ${label} list`);
    seen.add(k);
  }
}

export function diffKeyed(oldKeys, newKeys) {
  assertUnique(oldKeys, 'old');
  assertUnique(newKeys, 'new');
  const ops = [];
  const newSet = new Set(newKeys);
  for (const k of oldKeys) if (!newSet.has(k)) ops.push({ op: 'remove', key: k });
  const kept = oldKeys.filter((k) => newSet.has(k));
  const oldPos = new Map(kept.map((k, i) => [k, i]));
  const seq = newKeys.map((k) => (oldPos.has(k) ? oldPos.get(k) : -1));
  const stable = lisIndices(seq);
  // Walk backwards so each `before` anchor is already in its final place.
  for (let i = newKeys.length - 1; i >= 0; i--) {
    const key = newKeys[i];
    const before = i + 1 < newKeys.length ? newKeys[i + 1] : null;
    if (seq[i] < 0) ops.push({ op: 'insert', key, before });
    else if (!stable.has(i)) ops.push({ op: 'move', key, before });
  }
  return ops;
}

/** Reference applier (also what a host renderer must be equivalent to). */
export function applyKeyedOps(list, ops) {
  assertUnique(list, 'input');
  const out = list.slice();
  // Map/Set use SameValueZero; indexOf does not find NaN.
  const index = (key) => out.findIndex((item) => item === key || Object.is(item, key));
  for (const o of ops) {
    if (o.op === 'remove' || o.op === 'move') {
      const at = index(o.key);
      if (at < 0) throw new ReactiveError('E_REACTIVE_BAD_OP', `${o.op} of missing key ${String(o.key)}`);
      out.splice(at, 1);
      if (o.op === 'remove') continue;
    }
    const at = o.before === null ? out.length : index(o.before);
    if (at < 0) throw new ReactiveError('E_REACTIVE_BAD_OP', `anchor ${String(o.before)} missing`);
    out.splice(at, 0, o.key);
  }
  return out;
}
