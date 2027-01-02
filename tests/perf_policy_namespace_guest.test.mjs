import test from 'node:test';
import assert from 'node:assert/strict';
import {compileFreestandingCore} from '../src/freestanding-core.mjs';
import {compileProgramV2} from '../src/program-v2.mjs';
import {perfPolicySources} from './fixtures/perf-policy-source.mjs';

const load=code=>import('data:text/javascript,'+encodeURIComponent(code));
const symbols=['perf_can_record','perf_duration_ns','perf_next_dropped',
  'perf_should_sample','perf_valid_probe'];

test('the same functions in a namespace compile to standalone ESM with direct pure exports',async()=>{
  const {module,namespace:ns}=await perfPolicySources();
  const compiled=compileProgramV2(ns);
  const namespaced=await load(compiled);
  const modular=await load(compileFreestandingCore(module,'perf_policy'));
  assert.deepEqual(Object.keys(namespaced).sort(),symbols.slice().sort());
  assert.equal(Object.hasOwn(namespaced,'perf'),false,
    'namespace metadata must not become a runtime authority');
  assert.deepEqual(Object.keys(modular.perf_policy).sort(),symbols.slice().sort());
  for(const [key,divisor] of [[0n,1n],[42n,7n],[43n,7n],
        [-1n,1n],[0n,0n],[(1n<<63n)-1n,65536n]]){
    assert.equal(namespaced.perf_should_sample(key,divisor),
      modular.perf_policy.perf_should_sample(key,divisor));
  }
  for(const [start,stop] of [[0n,42n],[1n,42n],[42n,0n],[1n,(1n<<63n)-1n]])
    assert.equal(namespaced.perf_duration_ns(start,stop),
      modular.perf_policy.perf_duration_ns(start,stop));
  for(const count of [-1n,0n,2147483646n,2147483647n])
    assert.equal(namespaced.perf_next_dropped(count),modular.perf_policy.perf_next_dropped(count));
  for(const id of [0n,23n,29n,2147483647n,2147483648n])
    assert.equal(namespaced.perf_valid_probe(id),modular.perf_policy.perf_valid_probe(id));
});

test('namespaces cannot import or export host capabilities without an admitted linker',async()=>{
  const {namespace:ns}=await perfPolicySources();
  for(const evil of [
    ns.replace('namespace perf;','namespace perf;\nimport namespace host as h from secrets;'),
    ns.replace('namespace perf;','namespace perf;\nnamespace other;'),
    ns.replace('namespace perf;','namespace perf.tools;'),
    ns.replace('return dropped + 1;','return process.monotonic_ns();')
  ])assert.throws(()=>compileProgramV2(evil),/error: program v2:/);
});
