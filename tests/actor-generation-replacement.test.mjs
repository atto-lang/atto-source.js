import test from 'node:test';
import assert from 'node:assert/strict';
import {ActorGenerationFence} from '../src/actor-generation-fence.mjs';

// Three successive host fence objects representing one logical actor. The
// caller seals retired fences before publishing a successor. Numeric generation
// values may coincide across objects; issued owner identity must still matter.
test('retired fence leases never gain authority over a replacement fence', async () => {
  let schedules=0, probes=0, callbacks=0, denials=0, equalForeign=0;
  for(const a of [1,2,3]) for(const b of [1,2,3]) for(const c of [1,2,3])
    for(const reverse of [false,true]) for(const kind of ['microtask','immediate']) {
      const fences=[a,b,c].map(g=>{
        const f=new ActorGenerationFence();
        for(let i=1;i<g;i++) f.advanceGeneration();
        return f;
      });
      const leases=fences.map(f=>f.capture());
      const order=reverse?[2,1,0]:[0,1,2];
      const pending=[];
      function enqueue(invoke, expected) {
        const run=()=>{
          let called=0;
          assert.equal(invoke(()=>{called++;return true;}),expected);
          assert.equal(called,Number(expected));
          probes++; callbacks+=called; denials+=Number(!expected);
        };
        pending.push(kind==='microtask'?Promise.resolve().then(run):new Promise((resolve,reject)=>setImmediate(()=>{try{run();resolve();}catch(e){reject(e);}})));
      }
      for(const i of order) {
        enqueue(fn=>leases[i].tryRun(fn),i===2);
        for(const j of order) {
          enqueue(fn=>fences[j]._tryRun(leases[i],fn),i===2&&j===2);
          equalForeign+=Number(i!==j&&leases[i].generation===fences[j].generation);
        }
      }
      assert.equal(fences[0].close(),true);
      assert.equal(fences[1].close(),true);
      await Promise.all(pending);
      assert.deepEqual(leases.map(l=>l.current),[false,false,true]);
      schedules++;
    }
  assert.deepEqual([schedules,probes,callbacks,denials,equalForeign],[108,1296,216,1080,216]);
  console.log(`PASS REPLACEMENT schedules=${schedules} probes=${probes} callbacks=${callbacks} denials=${denials} equal_foreign=${equalForeign}`);
});
