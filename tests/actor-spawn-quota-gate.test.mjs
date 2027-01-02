import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ActorSpawnQuotaGate} from '../src/actor-spawn-quota-gate.mjs';

const unit = [1n, 2n, 3n, 4n];
const zero = [0n, 0n, 0n, 0n];
test('initialization debt survives retirement and failed starts drain', () => {
  const gate = new ActorSpawnQuotaGate(unit, 1, 1);
  for (let i = 0; i < 10000; ++i) {
    const p = gate.reserve(unit);
    const init = gate.beginInit(p);
    assert.equal(gate.tryEnterReceive(p), null);
    gate.retire(p);
    if (i === 0) {
      assert.throws(() => gate.releaseAfterQuiescence(p), /E_SPAWN_IN_FLIGHT/);
      assert.throws(() => gate.reserve(unit), /E_SPAWN_QUOTA/);
    }
    assert.equal(gate.completeInit(init, i % 2 === 0), false);
    gate.releaseAfterQuiescence(p);
  }
  assert.deepEqual(gate.usage, zero);
});

test('foreign, forged and replayed leases cannot release a new receive', () => {
  const gate = new ActorSpawnQuotaGate(unit, 1, 1);
  const foreign = new ActorSpawnQuotaGate(unit, 1, 1);
  const p = gate.reserve(unit);
  assert.equal(gate.completeInit(gate.beginInit(p), true), true);
  const first = gate.tryEnterReceive(p);
  assert.throws(() => foreign.finishReceive(first), /E_SPAWN_STALE_PERMIT/);
  assert.throws(() => gate.finishReceive({...first}), /E_SPAWN_STALE_PERMIT/);
  gate.finishReceive(first);
  const last = gate.tryEnterReceive(p);
  assert.throws(() => gate.finishReceive(first), /E_SPAWN_STALE_PERMIT/);
  assert.throws(() => gate.tryEnterReceive(p), /E_SPAWN_FULL/);
  gate.retire(p);
  assert.equal(gate.tryEnterReceive(p), null);
  assert.throws(() => gate.releaseAfterQuiescence(p), /E_SPAWN_IN_FLIGHT/);
  gate.finishReceive(last);
  gate.releaseAfterQuiescence(p);
  const next = gate.reserve(unit);
  assert.throws(() => gate.retire(p), /E_SPAWN_STALE_PERMIT/);
  assert.deepEqual(gate.usage, unit);
  gate.retire(next);
  gate.releaseAfterQuiescence(next);
  assert.deepEqual(gate.usage, zero);
});
