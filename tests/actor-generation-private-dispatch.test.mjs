import test from 'node:test';
import assert from 'node:assert/strict';
import { ActorGenerationFence } from '../src/actor-generation-fence.mjs';

test('shadowed public observations cannot grant expired, foreign or closed authority', () => {
  const owner = new ActorGenerationFence();
  const other = new ActorGenerationFence();
  const stale = owner.capture();
  owner.advanceGeneration();
  const live = owner.capture();
  const foreign = other.capture();
  const realTryRun = owner._tryRun.bind(owner);
  let commits = 0;
  const commit = () => { ++commits; return true; };
  owner._current = () => true;
  assert.equal(realTryRun(stale, commit), false);
  assert.equal(realTryRun(foreign, commit), false);
  assert.equal(realTryRun({}, commit), false);
  owner._tryRun = (_, cb) => cb();
  assert.equal(stale.current, false);
  assert.equal(stale.tryRun(commit), false);
  assert.equal(live.current, true);
  assert.equal(live.tryRun(commit), true);
  assert.equal(commits, 1);
  owner.close();
  assert.equal(live.current, false);
  assert.equal(live.tryRun(commit), false);
  assert.equal(realTryRun(live, commit), false);
  assert.equal(commits, 1);
});

test('prototype shadowing and exceptional commits cannot reopen stale leases', () => {
  const owner = new ActorGenerationFence();
  const stale = owner.capture();
  owner.advanceGeneration();
  const live = owner.capture();
  const proto = Object.getPrototypeOf(live);
  assert.equal(Object.isFrozen(proto), true);
  assert.throws(() => { proto.tryRun = cb => cb(); }, TypeError);
  assert.throws(() => Object.defineProperty(proto, 'current', {get: () => true}), TypeError);
  const fenceProto = ActorGenerationFence.prototype;
  const current = fenceProto._current, run = fenceProto._tryRun;
  let commits = 0;
  try {
    fenceProto._current = () => true;
    fenceProto._tryRun = (_, cb) => cb();
    assert.equal(stale.current, false);
    assert.equal(stale.tryRun(() => { ++commits; return true; }), false);
    assert.throws(() => live.tryRun(() => owner.close()), /cannot close/);
    assert.throws(() => live.tryRun(() => owner.advanceGeneration()), /cannot advance/);
    assert.throws(() => live.tryRun(() => live.tryRun(() => true)), /must not re-enter/);
    assert.equal(live.tryRun(() => { ++commits; return true; }), true);
    assert.equal(commits, 1);
  } finally {
    fenceProto._current = current;
    fenceProto._tryRun = run;
  }
});
