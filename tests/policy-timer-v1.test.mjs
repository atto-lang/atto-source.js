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

test('bounded replay against independent timer-delivery oracle', () => {
  let edges=0, traces=0;
  // All six-step traces of tick, arm, cancel, oldest/newest delivery, close.
  // The fake host deliberately retains cancelled and already-fired callbacks.
  for (let seq=0;seq<46656;seq++) {
    const h=host(), observed=[], expected=[], deliveries=[];
    let now=0n, closed=false, current=null, nextArm=0, cleared=0, digits=seq;
    const install=entry=>{current={...entry,index:deliveries.length};deliveries.push(current);};
    for (let j=0;j<6;j++,digits=Math.floor(digits/6)) {
      const action=digits%6;
      if (action===0) {now++;h.at(now);}
      else if (action===1) {
        if (closed) assert.throws(()=>h.timer.arm(ident(now+2n),()=>{}),/closed/);
        else {
          if(current)cleared++;
          const ordinal=++nextArm;
          h.timer.arm(ident(now+2n,1,ordinal),()=>observed.push(ordinal));
          install({ordinal,deadline:now+2n});
        }
      } else if (action===2) {
        assert.equal(h.timer.cancel(),current!==null);
        if(current)cleared++;
        current=null;
      } else if(action===5) {
        assert.equal(h.timer.close(),!closed);
        if(current)cleared++;
        current=null;closed=true;
      } else if(deliveries.length) {
        const i=action===3?0:deliveries.length-1;
        const delivery=deliveries[i];
        h.calls[i].fn();
        if(current===delivery) {
          if(now<delivery.deadline)install(delivery);
          else {expected.push(delivery.ordinal);current=null;}
        }
      }
      assert.equal(h.timer.pending,current!==null);
      assert.equal(h.calls.length,deliveries.length);
      assert.equal(h.cleared.length,cleared);
      assert.deepEqual(observed,expected);
      edges++;
    }
    traces++;
  }
  assert.equal(traces,46656);assert.equal(edges,279936);
  console.log(`POLICY_TIMER_REPLAY_PASS traces=${traces} transitions=${edges}`);
});
