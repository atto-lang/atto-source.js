import {test} from 'node:test';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {PolicyTimer} from '../src/policy-timer-v1.mjs';

function host() {
  let now = 0n; const calls = [], cleared = [];
  const timer = new PolicyTimer({clock: () => now, schedule: (fn, ms) => {
    const item = {fn, ms}; calls.push(item); return item;
  }, clear: x => cleared.push(x)});
  return {timer, calls, cleared, at: n => {now = n;}};
}
const ident = (deadline, generation=1, registration=1, version=1) => ({deadline,generation,registration,version});

test('early, duplicate and chunked deliveries cannot wake early', () => {
  const h = host(), wakes = [];
  const t = h.timer.arm(ident(2147483650n), x => wakes.push(x));
  assert.equal(h.calls[0].ms, 2147483647);
  h.at(1n); h.calls[0].fn(); assert.equal(h.calls.length,2);
  h.calls[0].fn(); assert.equal(h.calls.length,2);
  h.at(2147483648n); h.calls[1].fn(); assert.equal(h.calls[2].ms,2);
  h.at(2147483650n); h.calls[2].fn(); h.calls[2].fn();
  assert.deepEqual(wakes,[t]); assert.equal(h.timer.pending,false);
});
test('stale generation, registration and policy version cannot affect replacement', () => {
  for (const replacement of [ident(2n,2),ident(2n,1,2),ident(2n,1,1,2),ident(2n)]) {
    const h=host(), wakes=[];
    const old=h.timer.arm(ident(1n), x=>wakes.push(x));
    const fresh=h.timer.arm(replacement,x=>wakes.push(x));
    assert.equal(h.cleared.length,1); assert.equal(h.timer.cancel(old),false);
    h.at(2n); h.calls[0].fn(); assert.equal(h.timer.pending,true);
    h.calls[1].fn(); h.calls[0].fn(); assert.deepEqual(wakes,[fresh]);
  }
});
test('cancel and terminal close retire before physical callbacks', () => {
  const h=host(), wakes=[]; const token=h.timer.arm(ident(1n), x=>wakes.push(x));
  assert.equal(h.timer.cancel(token),true); h.at(1n); h.calls[0].fn();
  assert.equal(h.timer.cancel(token),false); h.timer.arm(ident(2n),x=>wakes.push(x));
  assert.equal(h.timer.close(),true); h.at(2n); h.calls[1].fn();
  assert.equal(h.timer.close(),false); assert.deepEqual(wakes,[]);
  assert.throws(()=>h.timer.arm(ident(3n),()=>{}),/closed/);
});
test('invalid or backward clock retires without wake', () => {
  const h=host(); h.at(3n); h.timer.arm(ident(4n),()=>assert.fail('wake'));
  h.at(2n); assert.throws(()=>h.calls[0].fn(),/backward/); assert.equal(h.timer.pending,false);
  h.at(-1n); assert.throws(()=>h.timer.arm(ident(4n),()=>{}),/clock/);
});
test('wake sink may rearm after retirement, old callback cannot clear new timer', () => {
  const h=host(), wakes=[];
  h.timer.arm(ident(1n),t=>{wakes.push(t); h.timer.arm(ident(2n),x=>wakes.push(x));});
  h.at(1n); h.calls[0].fn(); h.calls[0].fn(); assert.equal(h.timer.pending,true);
  h.at(2n); h.calls[1].fn(); assert.equal(wakes.length,2);
});
test('schedule failure and synchronous host delivery fail closed', () => {
  for (const schedule of [()=>{throw new Error('schedule failed');}, fn=>fn()]) {
    const timer=new PolicyTimer({clock:()=>0n,schedule,clear:()=>{}});
    assert.throws(()=>timer.arm(ident(1n),()=>assert.fail('wake')));
    assert.equal(timer.pending,false);
  }
});
test('real Node timer fires once at or after monotonic deadline', {timeout:2000}, async () => {
  const clock=()=>BigInt(Math.floor(performance.now()));
  const timer=new PolicyTimer({clock}); let count=0; const deadline=clock()+15n;
  try {
    const token=await new Promise(resolve=>timer.arm(ident(deadline),t=>{count++;resolve(t);}));
    assert.equal(token.deadline,deadline); assert.ok(clock()>=deadline);
    assert.equal(timer.pending,false); assert.equal(count,1);
  } finally {timer.close();}
});
