import test from 'node:test';
import assert from 'node:assert/strict';
import {ActorGenerationFence} from '../src/actor-generation-fence.mjs';

// Real deferred callbacks on the host event loop. The oracle tracks only
// logical continuation authority, not worker termination or heap release.
const modes = ['none','advance','twice','close','advance-close'];
const actions = (f, mode) => {
  if (mode === 'advance' || mode === 'twice' || mode === 'advance-close') f.advanceGeneration();
  if (mode === 'twice') f.advanceGeneration();
  if (mode === 'close' || mode === 'advance-close') f.close();
};
test('deferred old and fresh continuations retain independent fence authority', async () => {
  let schedules=0, probes=0, callbacks=0, denials=0;
  for (const a of modes) for (const b of modes)
    for (const reverse of [false,true]) for (const kind of ['microtask','immediate']) {
      const fences=[new ActorGenerationFence(),new ActorGenerationFence()];
      const old=fences.map(f=>f.capture()), modes=[a,b];
      const order=reverse?[1,0]:[0,1];
      const pending=[];
      const enqueue=(lease, eligible) => {
        const run=()=>{
          let called=0;
          assert.equal(lease.tryRun(()=>{called++;return true;}),eligible);
          assert.equal(called,Number(eligible));
          callbacks+=called; denials+=Number(!eligible); probes++;
        };
        pending.push(kind==='microtask'?Promise.resolve().then(run):new Promise((resolve,reject)=>setImmediate(()=>{try{run();resolve();}catch(e){reject(e);}})));
      };
      for(const i of order) enqueue(old[i],modes[i]==='none');
      for(const i of order) actions(fences[i],modes[i]);
      for(const i of order) {
        if(fences[i].closed) assert.throws(()=>fences[i].capture(),/closed/);
        else enqueue(fences[i].capture(),true);
      }
      await Promise.all(pending);
      for(const i of order) assert.equal(old[i].current,modes[i]==='none');
      schedules++;
    }
  assert.deepEqual([schedules,probes,callbacks,denials],[100,320,160,160]);
  console.log(`PASS QUEUED_GENERATION schedules=${schedules} probes=${probes} callbacks=${callbacks} denials=${denials}`);
});
