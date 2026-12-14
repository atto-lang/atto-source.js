import test from 'node:test';
import assert from 'node:assert/strict';
import {run,A,B,C} from './dst-compiled-actor-replay-v1.mjs';
import {observe} from './dst-compiled-actor-oracle-v1.mjs';
test('compiled guest: all three legal FIFO schedules execute and replay exactly',async()=>{
  for(const choices of [[A,B,C],[A,C,B],[C,A,B]]){
    const trace=await run({choices});
    assert.equal(trace.terminal,'drained');
    const stdout=trace.decisions.map(d=>d.observation.stdout);
    assert.deepEqual(stdout,choices.map(c=>c===B?'2\n':'1\n'));
    assert.deepEqual(await run({choices,replay:trace}),trace);
  }
});
test('compiled negative fixture produces genuine checked arithmetic panic and minimized witness',async()=>{
  const failure=await run({choices:[C,A,B],faulty:true});
  assert.equal(failure.terminal,'guest-panic');
  assert.deepEqual(failure.decisions.at(-1).observation,{kind:'panic',code:'E_GUEST_PANIC_1',actorType:'Counter',receiver:1});
  assert.deepEqual(await run({choices:[C,A,B],faulty:true,replay:failure}),failure);
  // Fresh execution, same source/module identity and exact failure observation.
  const shorter=await run({choices:[A,B],faulty:true});
  assert.deepEqual(shorter.identity,failure.identity);
  assert.deepEqual(shorter.decisions.at(-1).observation,failure.decisions.at(-1).observation);
  assert.deepEqual(await run({choices:[A,B],faulty:true,replay:shorter}),shorter);
  await assert.rejects(run({choices:[B],faulty:true}),/not enabled/);
  await assert.rejects(run({choices:[A],faulty:true}),/incomplete drain/);
  await assert.rejects(run({choices:[A,B],replay:shorter}),/identity divergence/);
  const repaired=await run({choices:[A,B,C]});
  assert.equal(repaired.terminal,'drained');
});
test('compiled replay refuses tampered enabled sets, order, observations and prefixes',async()=>{
  const choices=[A,B,C],trace=await run({choices});
  for(const change of [
    x=>x.decisions[0].enabled.pop(),
    x=>x.decisions[0].enabled.reverse(),
    x=>x.decisions[0].selected=B,
    x=>x.decisions[0].ordinal=9,
    x=>x.decisions[0].observation.stdout='forged',
    x=>x.decisions.pop(),
    x=>x.decisions.push(x.decisions[0]),
    x=>x.terminal='guest-panic'
  ]){
    const forged=structuredClone(trace);change(forged);
    await assert.rejects(run({choices,replay:forged}),/divergence/);
  }
  await assert.rejects(run({choices:[A,B]}),/incomplete drain/);
  await assert.rejects(run({choices:[B,A,C]}),/not enabled/);
});

test('execution oracle distinguishes verified failure, pass and incomplete candidates',async()=>{
  const baseline=await observe([C,A,B],true);
  const shorter=await observe([A,B],true);
  assert.match(baseline,/^VERIFIED_FAILURE\|[a-f0-9]{64}\|[a-f0-9]{64}\|[a-f0-9]{64}$/);
  assert.equal(shorter,baseline);
  assert.equal(await observe([A],true),'INCONCLUSIVE');
  assert.equal(await observe([B],true),'INCONCLUSIVE');
  assert.equal(await observe([A,A],true),'INCONCLUSIVE');
  assert.match(await observe([A,B,C],false),/^VERIFIED_PASS\|/);
});
