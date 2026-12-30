import test from 'node:test';
import assert from 'node:assert/strict';
import {StdTimeRuntime,MAX_TIME_NS as M} from '../src/std-time-runtime.mjs';
function harness(epoch=0n){
 let now=epoch,id=0;
 const pending=new Map();
 const host=new StdTimeRuntime({limit:1,now_ns:()=>now,schedule:(fn,ms)=>{pending.set(++id,{fn,ms});return id;},cancel:id=>pending.delete(id)});
 return {host,pending,set(v){now=v;},fire(v){now=v;const [id,r]=pending.entries().next().value;pending.delete(id);r.fn();}};
}
test('real host adapter waits absolute phase and skips late releases without drift',async()=>{
 const h=harness(5n),i=h.host.phase_locked_interval(10n);
 let a=i.next();assert.equal(h.pending.size,1);
 await assert.rejects(i.next(),/IntervalBusy/);
 h.fire(14n);assert.equal(h.pending.size,1);
 h.fire(15n);assert.deepEqual(await a,{index:1n,skipped:0n,release_ns:15n});
 h.set(39n);a=i.next();h.fire(45n);
 assert.deepEqual(await a,{index:4n,skipped:2n,release_ns:45n});
 a=i.next();h.fire(55n);assert.deepEqual(await a,{index:5n,skipped:0n,release_ns:55n});
 assert.equal(h.host.pending,0);assert.equal(i.last_index,5n);
});
test('abort while pending never publishes and releases host quota',async()=>{
 const h=harness(),c=new AbortController(),i=h.host.phase_locked_interval(10n,{signal:c.signal});
 const p=i.next();c.abort();await assert.rejects(p,/TimerCancelled/);
 assert.equal(i.last_index,0n);assert.equal(h.host.pending,0);assert.equal(h.pending.size,0);
 await assert.rejects(i.next(),/IntervalClosed/);
});
test('invalid period, absolute overflow and between-pull clock regression fail closed',async()=>{
 const h=harness(M-5n);assert.throws(()=>h.host.phase_locked_interval(0n),/InvalidPeriod/);
 const i=h.host.phase_locked_interval(6n);await assert.rejects(i.next(),/IntervalOverflow/);
 assert.equal(h.pending.size,0);assert.equal(i.last_index,0n);
 const k=harness(5n),j=k.host.phase_locked_interval(10n);
 const p=j.next();k.fire(15n);await p;k.set(14n);
 await assert.rejects(j.next(),/ClockWentBackwards/);
 assert.equal(j.last_index,1n);assert.equal(k.pending.size,0);
});
test('absolute wait does not shift deadline even when sampled late',async()=>{
 const h=harness(100n);const p=h.host.sleep_until_ns(90n);
 assert.equal([...h.pending.values()][0].ms,0);h.fire(100n);await p;
 assert.equal(h.host.pending,0);
});

test('clock regression between physical wake and periodic publication fails closed',async()=>{
 const h=harness(5n),i=h.host.phase_locked_interval(10n);
 const p=i.next();
 h.fire(45n);h.set(35n);
 await assert.rejects(p,/ClockWentBackwards/);
 assert.equal(i.last_index,0n);
 assert.equal(h.host.pending,0);
 const next=i.next();await assert.rejects(next,/ClockWentBackwards/);
 h.set(45n);const retry=i.next();h.fire(45n);
 assert.deepEqual(await retry,{index:4n,skipped:3n,release_ns:45n});
});
test('cancellation after physical receipt but before publication wins',async()=>{
 const h=harness(),c=new AbortController(),i=h.host.phase_locked_interval(10n,{signal:c.signal});
 const p=i.next();h.fire(20n);c.abort();
 await assert.rejects(p,/IntervalClosed/);
 assert.equal(i.last_index,0n);assert.equal(h.host.pending,0);
});
