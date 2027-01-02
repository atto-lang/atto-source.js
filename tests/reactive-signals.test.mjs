import test from 'node:test';
import assert from 'node:assert/strict';
import { signal, effect, batch, reactive_scope } from '../src/reactive-state-v1.mjs';

test('capabilities and same-value versioning', () => {
  const s = signal(NaN), r = s.read_only(), w = s.write_only();
  assert.deepEqual(Object.keys(w), ['set']);
  assert.equal(r.set, undefined);
  assert.equal(r.write_only, undefined);
  assert.ok(Object.isFrozen(r) && Object.isFrozen(w));
  w.set(NaN);
  assert.equal(r.version(), 0);
  w.set(-0);
  assert.equal(s.replace(0), -0);
  assert.equal(r.version(), 2);
  assert.equal(r.get(), 0);
});

test('only get tracks, subscribe isolates incidental reads and coalesces', () => {
  const s = signal(0), other = signal(0), seen = [];
  let runs = 0;
  const end = effect(() => { s.peek(); s.version(); runs++; });
  const off = s.read_only().subscribe(v => { other.get(); seen.push(v); });
  other.set(2);
  batch(() => { s.set(1); s.update(v => v + 1); });
  off(); off(); s.set(3); end();
  assert.deepEqual(seen, [0, 2]);
  assert.equal(runs, 1);
});

test('wait checks immediately, skips intermediate writes and detaches on success', async () => {
  const s = signal(0), seen = [];
  assert.equal(await s.wait_until(v => v === 0), 0);
  const done = s.read_only().wait_until(v => { seen.push(v); return v > 1; });
  batch(() => { s.set(9); s.set(1); });
  s.set(3); s.set(4);
  assert.equal(await done, 3);
  assert.deepEqual(seen, [0, 1, 3]);
});

test('abort wins before registration, while pending or inside predicate', async () => {
  for (const when of ['before', 'pending', 'during']) {
    const s = signal(0), c = new AbortController();
    let calls = 0;
    if (when === 'before') c.abort();
    const wait = s.wait_until(v => {
      calls++;
      if (v === 1) c.abort();
      return v > 0;
    }, { signal: c.signal });
    if (when === 'pending') c.abort();
    s.set(1); s.set(2);
    await assert.rejects(wait, { name: 'AbortError' });
    assert.equal(calls, { before: 0, pending: 1, during: 2 }[when]);
  }
});

test('predicate failure rejects just its own waiter', async () => {
  const s = signal(0);
  const failed = s.wait_until(v => { if (v) throw Error('predicate'); return false; });
  const ok = s.wait_until(v => v === 1);
  s.set(1);
  await assert.rejects(failed, /predicate/);
  assert.equal(await ok, 1);
  await assert.rejects(s.wait_until(() => 1), TypeError);
});

test('scope releases in reverse order even after errors and cancels queued work', async () => {
  const s = signal(0), scope = reactive_scope(), log = [];
  scope.subscribe(s, v => log.push(v));
  scope.effect(() => () => log.push('first'));
  scope.effect(() => () => { log.push('last'); throw Error('cleanup'); });
  const wait = scope.wait_until(s, v => v > 0);
  batch(() => { s.set(1); assert.throws(scope.dispose, AggregateError); });
  scope.dispose(); s.set(2);
  await assert.rejects(wait, { name: 'AbortError' });
  assert.deepEqual(log, [0, 'last', 'first']);
  assert.throws(() => scope.subscribe(s, () => {}), { code: 'E_REACTIVE_DISPOSED' });
});

test('self disposal during a rerun releases newly returned cleanup once', () => {
  const s = signal(0), log = [];
  const stop = effect(() => {
    const v = s.get();
    if (v) stop();
    return () => log.push(v);
  });
  s.set(1); s.set(2); stop();
  assert.deepEqual(log, [0, 1]);
});

test('closing an ancestor during initial registration cannot requeue the effect', () => {
  const parent = reactive_scope(), child = parent.child(), x = signal(0), log = [];
  const off = child.effect(() => {
    log.push(x.get());
    parent.dispose();
    x.set(1);
    return () => log.push('cleanup');
  });
  x.set(2);
  off();
  assert.deepEqual(log, [0, 'cleanup']);
  assert.throws(child.child, {code:'E_REACTIVE_DISPOSED'});
});

test('child release removes queued subscriptions and waits without stopping siblings', async () => {
  const root = reactive_scope(), a = root.child(), leaf = a.child(), b = root.child();
  const x = signal(0), seen = [];
  const waiting = leaf.wait_until(x, v => v === 1);
  leaf.subscribe(x, v => seen.push('a'+v));
  b.subscribe(x, v => seen.push('b'+v));
  batch(() => { x.set(1); a.dispose(); });
  await assert.rejects(waiting, {name:'AbortError'});
  x.set(2);
  root.dispose();
  x.set(3);
  assert.deepEqual(seen, ['a0','b0','b1','b2']);
});

test('ancestor closing blocks re-registration and continues after nested cleanup errors', () => {
  const root = reactive_scope(), log = [];
  root.effect(() => () => log.push('oldest'));
  const child = root.child();
  child.effect(() => () => { log.push('child'); throw Error('nested failure'); });
  root.effect(() => () => {
    log.push('newest');
    assert.throws(() => child.effect(() => log.push('late')), {code:'E_REACTIVE_DISPOSED'});
  });
  assert.throws(root.dispose, AggregateError);
  child.dispose();
  root.dispose();
  assert.deepEqual(log, ['newest', 'child', 'oldest']);
});

test('scope nesting has a deterministic bound', () => {
  const parent = reactive_scope();
  let current = parent;
  for (let i=0; i<64; i++) current = current.child();
  assert.throws(current.child, {code:'E_REACTIVE_DEPTH'});
  parent.dispose();
  assert.throws(current.child, {code:'E_REACTIVE_DISPOSED'});
});
