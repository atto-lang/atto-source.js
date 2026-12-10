import assert from 'node:assert/strict';
import { ActorTerminalDrainGate } from '../src/actor-terminal-drain.mjs';

// Independent transition table: rejected events leave the state unchanged.
const next = [[1,-1,-1,-1,-1,-1],[-1,2,5,-1,-1,-1],[-1,-1,-1,3,-1,-1],[-1,-1,-1,-1,4,5],[-1,-1,-1,-1,-1,-1],[-1,-1,-1,-1,-1,-1]];
let checks = 0;
for (let history = 0; history < 279936; history++) {
  let code = history, state = 0;
  const gate = new ActorTerminalDrainGate();
  for (let step = 0; step < 7; step++, code = Math.floor(code / 6)) {
    const event = code % 6, target = next[state][event];
    assert.equal(gate.apply(event), target >= 0); checks++;
    if (target >= 0) state = target;
    assert.equal(gate.phase, state); checks++;
    assert.equal(gate.refundable, state === 4); checks++;
    assert.equal(gate.apply(255), false); checks++;
  }
}
// Fixed-point exploration of all reachable abstract states, independent of history length.
// Track the accepted protocol milestones; failures permanently fence refund.
const todo = [{ path: [], state: 0, seen: 0 }];
const visited = new Set();
let edges = 0;
while (todo.length) {
  const { path, state, seen } = todo.pop();
  const key = `${state}:${seen}`;
  if (visited.has(key)) continue;
  visited.add(key);
  for (let event = 0; event < 6; event++) {
    const gate = new ActorTerminalDrainGate();
    for (const prior of path) gate.apply(prior);
    const accepted = gate.apply(event);
    const target = next[state][event];
    assert.equal(accepted, target >= 0);
    assert.equal(gate.phase, target < 0 ? state : target);
    const milestones = accepted ? seen | (1 << event) : seen;
    assert.ok(!gate.refundable || (milestones & 27) === 27);
    assert.ok((milestones & 36) === 0 || !gate.refundable);
    todo.push({path: [...path, event], state: gate.phase, seen: milestones});
    edges++;
  }
}
console.log(`PASS JS_TERMINAL_DRAIN histories=279936 transitions=1959552 checks=${checks} reachable=${visited.size} edges=${edges}`);
