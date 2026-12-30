import test from 'node:test';
import assert from 'node:assert/strict';
import { ActorTerminalDrainGate } from '../src/actor-terminal-drain.mjs';
const prefixes = [[],[0],[0,1],[0,1,3],[0,1,3,4],[0,2],[0,1,3,5]];
const words = [[0,1,3,4],[0,1,3,5],[0,2]];
const phase = h => h.join(',') === '0,2' || h.join(',') === '0,1,3,5' ? 5 : h.length;
const domain = [0,1,2,3,4,5,255];
const events = [0,1].flatMap(lane => domain.map(event => [lane,event]));
function replay(initial, schedule) {
  const history = initial.map(h => [...h]);
  const gates = history.map(h => {
    const g = new ActorTerminalDrainGate();
    for (const e of h) assert.equal(g.apply(e),true);
    return g;
  });
  const accepted = [];
  for (const [lane,event] of schedule) {
    const other = 1-lane, before = [gates[other].phase,gates[other].refundable];
    const candidate = [...history[lane],event];
    const admit = words.some(w => candidate.length <= w.length && candidate.every((v,i) => v === w[i]));
    assert.equal(gates[lane].apply(event),admit);
    if (admit) history[lane] = candidate;
    accepted.push(admit);
    assert.deepEqual([gates[other].phase,gates[other].refundable],before);
    for (let i=0;i<2;i++) {
      assert.equal(gates[i].phase,phase(history[i]));
      assert.equal(gates[i].refundable,phase(history[i])===4);
    }
  }
  return {state:gates.map(g=>[g.phase,g.refundable]),accepted};
}
test('two independent terminal-drain instances refine prefix product and commute across lanes', () => {
  let schedules=0,steps=0,commutations=0;
  for(const a of prefixes) for(const b of prefixes) for(const first of events) for(const second of events) {
    const result=replay([a,b],[first,second]); schedules++; steps+=2;
    if(first[0]!==second[0]) {
      const reversed=replay([a,b],[second,first]); schedules++; steps+=2; commutations++;
      assert.deepEqual(result.state,reversed.state);
      assert.deepEqual(result.accepted,[...reversed.accepted].reverse());
    }
  }
  assert.deepEqual([schedules,steps,commutations],[14406,28812,4802]);
  console.log(`PASS PRODUCT schedules=${schedules} steps=${steps} commutations=${commutations}`);
});
