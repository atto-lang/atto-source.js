import test from 'node:test';
import assert from 'node:assert/strict';
import { ActorGenerationFence } from '../src/actor-generation-fence.mjs';

// Exhaustive bounded refinement check of the actual host generation fence.
// Two independent actors, four steps, with an initial and a latest lease per
// actor. The model is logical authority, not physical heap reclamation.
test('all four-edge generation histories preserve independent actor authority', () => {
  const ops = ['capture','advance','close','old','latest','throw','reenter','foreign'];
  const width = 2 * ops.length;
  let histories = 0, checkpoints = 0, callbacks = 0, denied = 0;
  for (let code = 0; code < width ** 4; code++) {
    const fences = [new ActorGenerationFence(), new ActorGenerationFence()];
    const state = [0,1].map(() => ({gen:1, closed:false, latest:1}));
    const old = fences.map(f => f.capture());
    const latest = [...old];
    let remaining = code;
    for (let step = 0; step < 4; step++) {
      const edge = remaining % width;
      remaining = Math.floor(remaining / width);
      const i = Math.floor(edge / ops.length), j = 1-i, op = ops[edge % ops.length];
      const f = fences[i], s = state[i];
      if (op === 'capture') {
        if (s.closed) assert.throws(() => f.capture(), /closed/);
        else { latest[i] = f.capture(); s.latest = s.gen; }
      } else if (op === 'advance') {
        if (s.closed) assert.throws(() => f.advanceGeneration(), /closed/);
        else assert.equal(f.advanceGeneration(), ++s.gen);
      } else if (op === 'close') {
        assert.equal(f.close(), !s.closed); s.closed = true;
      } else {
        const lease = op === 'old' ? old[i] : op === 'foreign' ? latest[j] : latest[i];
        const eligible = op !== 'foreign' && !s.closed && (op === 'old' ? s.gen === 1 : s.latest === s.gen);
        const sentinel = new Error('injected callback failure');
        let calls = 0;
        const commit = () => {
          calls++;
          if (op === 'throw') throw sentinel;
          if (op === 'reenter') {
            assert.throws(() => f.advanceGeneration(), /cannot advance inside/);
            assert.throws(() => f.close(), /cannot close inside/);
            assert.throws(() => lease.tryRun(() => { throw new Error('nested callback ran'); }), /must not re-enter/);
            const peer = state[j];
            assert.equal(latest[j].tryRun(() => true), !peer.closed && peer.latest === peer.gen);
          }
          return true;
        };
        const invoke = () => f._tryRun(lease, commit);
        if (eligible && op === 'throw') assert.throws(invoke, e => e === sentinel);
        else assert.equal(invoke(), eligible);
        assert.equal(calls, eligible ? 1 : 0);
        callbacks += calls;
        if (!eligible) denied++;
      }
      // Probe both actors after every edge; also proves exception cleanup
      // restored the logical commit guard before the next operation.
      for (let k = 0; k < 2; k++) {
        const m = state[k], runtime = fences[k];
        assert.equal(runtime.generation, m.gen);
        assert.equal(runtime.closed, m.closed);
        assert.equal(old[k].current, !m.closed && m.gen === 1);
        assert.equal(latest[k].current, !m.closed && m.latest === m.gen);
        assert.equal(latest[k].tryRun(() => true), !m.closed && m.latest === m.gen);
      }
      checkpoints++;
    }
    histories++;
  }
  assert.equal(histories, 65536);
  assert.equal(checkpoints, 262144);
  assert(callbacks > 0 && denied > 0);
  console.log(`GENERATION_HISTORY_PASS histories=${histories} checkpoints=${checkpoints} callbacks=${callbacks} denied=${denied}`);
});
