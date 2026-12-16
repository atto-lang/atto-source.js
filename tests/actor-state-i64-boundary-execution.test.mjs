import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transpile_to_worker, TranspileError } from '../src/transpile-worker.mjs';

const MIN = -(1n << 63n), MAX = (1n << 63n) - 1n;
const fixtures = ['inline_counter', 'attached_counter', 'attached_initialized'];
const read = name => readFileSync(new URL('./fixtures/actor-attached-state-v1/pass/'+name+'.atto', import.meta.url), 'utf8');
function source(name, initial, send) {
  const original = read(name);
  const changed = original.replace('s.count = 0;', 's.count = '+initial+';')
    .replace('let int count: 0;', 'let int count: '+initial+';')
    .replace('counter.send(1)', 'counter.send('+send+')');
  return changed;
}
function route(value) {
  const buffer = new ArrayBuffer(8);
  new DataView(buffer).setBigInt64(0, value, true);
  return { actor_id: 1, wire_type: 'i64', buffer };
}
async function compile(text) {
  const a = transpile_to_worker(text);
  assert.equal(a.guest_abi, 'atto.js.browser.actor-state-counter-preview.v1');
  return import('data:text/javascript;charset=utf-8,'+encodeURIComponent(a.module_source));
}
function panic(error) {
  assert.equal(error.message, 'E_GUEST_PANIC_1');
  assert.equal(error.actor_failure?.kind, 'panic');
  assert.equal(error.actor_failure?.actor_id, 1);
  return true;
}
test('real emitted worker: all layouts, signed bounds, exact admission and terminal overflow', async () => {
  let cases = 0;
  for (const name of fixtures) for (const initial of [MIN, MIN+1n, -1n, 0n, 1n, MAX-1n, MAX]) {
    for (const delta of [MIN,-1n,0n,1n,MAX]) {
      const mod = await compile(source(name, initial, 0n));
      const actor = await mod.create_tenant({tenant:'same',generation:1});
      const sibling = await mod.create_tenant({tenant:'same',generation:2});
      await actor.on_message(); await sibling.on_message();
      await assert.rejects(actor.on_route(route(delta)), /E_ADMISSION_PENDING/);
      assert.equal((await actor.on_drain()).stdout, initial+'\n');
      const sum = initial + delta;
      if (sum < MIN || sum > MAX) {
        await assert.rejects(actor.on_route(route(delta)), panic);
        await assert.rejects(actor.on_route(route(0n)), /E_ACTOR_RETIRED/);
        await assert.rejects(actor.on_drain(), /E_ACTOR_RETIRED/);
      } else {
        assert.equal((await actor.on_route(route(delta))).stdout, sum+'\n');
        assert.equal((await actor.on_route(route(0n))).stdout, sum+'\n');
      }
      assert.equal((await sibling.on_drain()).stdout, initial+'\n');
      assert.equal(typeof actor.receive, 'undefined');
      await actor.on_stop(); await sibling.on_stop();
      ++cases;
    }
  }
  assert.equal(cases, 105);
  console.log('ACTOR_I64_GUEST_BOUNDARY_PASS cases='+cases);
});
test('first admitted turn overflow retires without output; out-of-range literals reject before emission', async () => {
  for (const name of fixtures) {
    for (const [initial,delta] of [[MIN,-1n],[MAX,1n]]) {
      const mod = await compile(source(name,initial,delta));
      const actor = await mod.create_tenant({tenant:'t',generation:1});
      assert.equal((await actor.on_message()).stdout,'');
      await assert.rejects(actor.on_drain(),panic);
      await assert.rejects(actor.on_drain(),/E_ACTOR_RETIRED/);
    }
    for (const bad of [MIN-1n,MAX+1n]) {
      for (const text of [source(name,bad,0n),source(name,0n,bad)])
        assert.throws(()=>transpile_to_worker(text), e=>e instanceof TranspileError && e.code==='E_INT_OVERFLOW');
    }
  }
});
