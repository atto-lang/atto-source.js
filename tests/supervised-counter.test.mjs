import {test} from 'node:test';
import assert from 'node:assert/strict';
import {supervisedCounter} from '../src/supervised-counter.mjs';
import {compile_reversible_counter} from '../src/transpile-worker.mjs';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('reversible-counter.atto',import.meta.url),'utf8');
const {module}=compile_reversible_counter(source);
const kernel=await import('data:text/javascript;base64,'+Buffer.from(module).toString('base64'));

test('private reverse delivery preserves live state and consumes the capability',()=>{
  const {actor,supervisor:s}=supervisedCounter(kernel,4);
  assert.deepEqual(Object.keys(actor),['deliver']);
  assert.deepEqual(s.recover(s.checkpoint()),{recovered:1n,steps:0});
  for(const n of [7n,-9n,-(1n<<63n),(1n<<63n)-1n]) actor.deliver(n);
  const token=s.checkpoint(), before=s.inspect();
  assert.equal(before.historyBytes,32);
  assert.throws(()=>actor.deliver(1n),/history full/);
  assert.deepEqual(s.recover(token),{recovered:1n,steps:4});
  assert.deepEqual(s.inspect(),before);
  assert.throws(()=>s.recover(token),/stale/);
  s.close();
  assert.throws(()=>actor.deliver(1n),/unavailable/);
  assert.throws(()=>s.checkpoint(),/unavailable/);
});

test('foreign incarnation, cloned and superseded checkpoints fail closed',()=>{
  const a=supervisedCounter(kernel),b=supervisedCounter(kernel);
  const first=a.supervisor.checkpoint();
  assert.throws(()=>b.supervisor.recover(first),/foreign/);
  b.supervisor.checkpoint();
  assert.throws(()=>b.supervisor.recover(first),/foreign/);
  assert.throws(()=>a.supervisor.recover({...first}),/foreign/);
  a.actor.deliver(2n);
  assert.throws(()=>a.supervisor.recover(first),/stale/);
  const old=a.supervisor.checkpoint(), latest=a.supervisor.checkpoint();
  assert.throws(()=>a.supervisor.recover(old),/stale/);
  assert.equal(a.supervisor.recover(latest).steps,1);
});

test('panic, reentry and inverse mismatch cannot overwrite live state',()=>{
  for(const kind of ['panic','reenter','wrong']){
    const {actor,supervisor:s}=supervisedCounter({
      forward:kernel.forward,
      inverse(r){
        if(kind==='panic') throw Error('panic');
        if(kind==='reenter') actor.deliver(5n);
        r[0]=0n;
      }
    });
    actor.deliver(3n);
    const before=s.inspect(), token=s.checkpoint();
    assert.throws(()=>s.recover(token),/panic|unavailable|mismatch/);
    assert.deepEqual(s.inspect(),before);
    assert.throws(()=>s.recover(token),/stale/);
    actor.deliver(4n);
    assert.equal(s.inspect().delivered,2);
  }
});

test('invalid amounts and failed delivery never enter history',()=>{
  for(const n of [0,65537,NaN,1.1]) assert.throws(()=>supervisedCounter(kernel,n));
  const {actor,supervisor:s}=supervisedCounter({forward(){throw Error('panic');},inverse:kernel.inverse});
  for(const n of [1,1n<<63n,-(1n<<63n)-1n]) assert.throws(()=>actor.deliver(n),/amount/);
  assert.equal(s.inspect().delivered,0);
  assert.throws(()=>actor.deliver(5n),/panic/);
  assert.throws(()=>s.checkpoint(),/unavailable/);
});
