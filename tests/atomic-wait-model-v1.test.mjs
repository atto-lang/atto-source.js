import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkerControlLoop} from '../src/worker-control-loop.mjs';
import {createAtomicWaitArbiter} from '../src/atomic-wait-arbiter-v1.mjs';

// Bounded independent sequential state model. Real scheduler and native cell,
// explicit notification/cancellation only; real timeout behavior is covered separately.
function verifyHistories(createWorkerControlLoop,createAtomicWaitArbiter) {
  const ops=['wait','mismatch','zero','cancel0','cancel1','notify','drain','retire','close'];
  let histories=0, transitions=0;
  function check(trace) {
    const turns=[],out=[],handles=[],pending=new Set(),queued=[],expected=[];
    const loop=createWorkerControlLoop({maxOwners:1,maxSuspended:3,maxReady:1,postTurn:f=>turns.push(f)});
    let epoch=1, generation=0, closed=false;
    if(!loop.attachOwner('actor',epoch))throw Error('initial attach');
    const arb=createAtomicWaitArbiter(loop,{maxWaiters:2,generationLimit:3});
    const eq=(a,b,label)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error(trace.join(',')+' '+label+': '+JSON.stringify(a)+' != '+JSON.stringify(b));};
    const settle=(i,kind)=>{if(!pending.delete(i))return false;queued.push([i,kind]);return true;};
    const drain=()=>{let n=0;while(turns.length){if(++n>20)throw Error('dispatch did not quiesce');turns.shift()();}expected.push(...queued.splice(0));};
    try {
      for(const op of trace) {
        if(op==='wait'||op==='mismatch'||op==='zero') {
          const id=generation;
          const allowed=!closed&&pending.size<2&&pending.size+queued.length<3&&generation<3;
          const h=arb.wait_async('actor',epoch,op==='mismatch'?1n:0n,op==='zero'?0:60000,v=>{out.push([id,v]);});
          eq(h!==null,allowed,'admission');
          if(allowed){handles.push(h);generation++;eq(h.generation,generation,'identity');pending.add(id);if(op!=='wait')settle(id,op==='zero'?'timeout':'mismatch');}
        } else if(op.startsWith('cancel')) {
          const i=Number(op.slice(-1));
          if(handles[i])eq(handles[i].cancel(),settle(i,'cancelled'),'cancel');
        } else if(op==='notify') {
          const n=pending.size;for(const i of pending)settle(i,'notified');eq(arb.notify_all(),n,'notify count');
        } else if(op==='drain') {
          drain();
        } else if(op==='retire') {
          const permitted=pending.size===0;
          eq(loop.retireOwner('actor',epoch),permitted,'retire');
          if(permitted){queued.length=0;eq(loop.attachOwner('actor',++epoch),true,'reattach');}
        } else if(op==='close') {
          eq(arb.close(),!closed,'close');closed=true;for(const i of pending)settle(i,'cancelled');
        }
        eq(arb.stats,{active:pending.size,generation,closed},'arbiter stats');
        eq(loop.stats.retainedOwners,pending.size,'physical owner credits');
        eq(loop.stats.suspended,pending.size+queued.length,'suspension accounting');
        eq(loop.stats.ready,Math.min(1,queued.length),'ready bound');
        eq(loop.stats.settled,Math.max(0,queued.length-1),'settled backlog');
        eq(out,expected,'dispatch trace');transitions++;
      }
      arb.close();closed=true;for(const i of pending)settle(i,'cancelled');drain();
      eq(out,expected,'final dispatch trace');eq(loop.stats.retainedOwners,0,'final credits');
      eq(loop.stats.suspended,0,'final suspensions');
    } finally {arb.close();while(turns.length)turns.shift()();}
    histories++;
  }
  function walk(trace,depth){if(depth===0){check(trace);return;}for(const op of ops)walk([...trace,op],depth-1);}
  walk([],4);
  check(['wait','wait','cancel0','drain','retire','wait','cancel0','notify','drain','wait']);
  return {histories,transitions};
}

test('bounded owner-lane wait histories refine independent state machine',()=>{
  assert.deepEqual(verifyHistories(createWorkerControlLoop,createAtomicWaitArbiter),{histories:6562,transitions:26254});
});
