import test from 'node:test';
import assert from 'node:assert/strict';
import {ActorGenerationFence} from '../src/actor-generation-fence.mjs';

// HOST_ONLY: synchronous generation commits and real queued callbacks.
// This does not prove physical worker teardown or code-image reclamation.
test('commit unwind releases only its own gate and queued leases respect replacement', async () => {
  let schedules=0, callbacks=0, denials=0, nestedDenials=0, unwinds=0;
  for(const mode of ['true','false','throw','nonboolean'])
    for(const terminal of ['advance','close'])
      for(const kind of ['microtask','immediate'])
        for(const reverse of [false,true])
          for(let repeat=0;repeat<4;repeat++){
            const a=new ActorGenerationFence(), b=new ActorGenerationFence();
            const old=a.capture(), peer=b.capture();
            const pending=[];
            const enqueue=(lease,expected)=>{
              const run=()=>{
                let called=0;
                assert.equal(lease.tryRun(()=>{called++;return true}),expected);
                assert.equal(called,Number(expected));
                callbacks+=called;denials+=Number(!expected);
              };
              pending.push(kind==='microtask'?Promise.resolve().then(run):new Promise((resolve,reject)=>setImmediate(()=>{try{run();resolve()}catch(e){reject(e)}})));
            };
            const schedule=()=>{for(const [lease,ok] of reverse?[[peer,true],[old,false]]:[[old,false],[peer,true]])enqueue(lease,ok)};
            const failure=new Error('injected commit fault');
            const commit=()=>old.tryRun(()=>{
              assert.throws(()=>a.advanceGeneration(),/cannot advance inside/);
              assert.throws(()=>a.close(),/cannot close inside/);
              assert.throws(()=>old.tryRun(()=>{throw Error('nested callback executed')}),/must not re-enter/);
              nestedDenials+=3;
              assert.equal(peer.tryRun(()=>true),true);
              schedule();
              if(mode==='throw')throw failure;
              if(mode==='nonboolean')return Promise.resolve(true);
              return mode==='true';
            });
            if(mode==='throw'){assert.throws(commit,e=>e===failure);unwinds++}
            else if(mode==='nonboolean'){assert.throws(commit,/synchronous boolean/);unwinds++}
            else assert.equal(commit(),mode==='true');
            assert.equal(old.current,true);
            if(terminal==='advance'){assert.equal(a.advanceGeneration(),2);enqueue(a.capture(),true)}
            else {assert.equal(a.close(),true);assert.throws(()=>a.capture(),/closed/)}
            await Promise.all(pending);
            assert.equal(old.current,false);
            assert.equal(peer.current,true);
            assert.equal(b.generation,1);
            schedules++;
          }
  assert.deepEqual([schedules,callbacks,denials,nestedDenials,unwinds],[128,192,128,384,64]);
  console.log('PASS GENERATION_COMMIT_UNWIND schedules=128 callbacks=192 denials=128 nested_denials=384 unwinds=64');
});
