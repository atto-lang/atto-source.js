// Actual JS asynchronous invocation; no parallel event-loop or allocator claim.
import assert from 'node:assert/strict';
import {SelectContinuationFence} from '../src/select-continuation-fence.mjs';
import {createMultiPoolReservationLedger as make} from '../src/multi-pool-reservation-ledger-v1.mjs';
const MAX=(1n<<64n)-1n;
const gate=()=>{let open;const promise=new Promise(r=>{open=r});return {promise,open};};
async function run(fail,callbackFails){
  const p=make([MAX,MAX],3),a=new SelectContinuationFence({maxTickets:1}),b=new SelectContinuationFence({maxTickets:1});
  const ra=p.reserve([MAX-1n,2n]),rb=p.reserve([1n,MAX-2n]);
  assert(ra&&rb);
  const ta=a.register(),tb=b.register(),ac=gate(),bc=gate(),release=gate(),peerDone=gate(),subjectRelease=gate();
  const fault=new Error('callback failure');
  const x=(async()=>{
    try{
      assert(await a.tryInvoke(ta,async()=>{ac.open();await release.promise;if(callbackFails)throw fault;}));
      assert(!callbackFails);
    }catch(e){assert.equal(e,fault);assert(callbackFails);}
    await peerDone.promise;
    await subjectRelease.promise;
    assert(a.retirementReady);
    return !fail&&p.acknowledgeReclaim(ra);
  })();
  const y=(async()=>{
    assert(await b.tryInvoke(tb,async()=>{bc.open();await release.promise;}));
    assert(b.retirementReady);
    const result=p.acknowledgeReclaim(rb);peerDone.open();return result;
  })();
  await Promise.all([ac.promise,bc.promise]);
  assert(a.close()&&b.close());assert(!a.retirementReady&&!b.retirementReady);
  assert.deepEqual(p.snapshot(),[MAX,MAX]);
  assert.equal(p.reserve([1n,null]),null);assert.equal(p.reserve([null,1n]),null);
  release.open();
  await peerDone.promise;
  assert.deepEqual(p.snapshot(),[MAX-1n,2n],'peer-only refund vector');
  assert(!p.acknowledgeReclaim(rb));
  const intermediate=p.reserve([1n,MAX-2n]);assert(intermediate);
  assert.deepEqual(p.snapshot(),[MAX,MAX]);
  assert(p.acknowledgeReclaim(intermediate));
  assert.deepEqual(p.snapshot(),[MAX-1n,2n]);
  subjectRelease.open();
  assert.deepEqual(await Promise.all([x,y]),[!fail,true]);
  assert(a.retirementReady&&b.retirementReady);
  assert(!p.acknowledgeReclaim(rb));if(!fail)assert(!p.acknowledgeReclaim(ra));
  const expected=fail?[MAX-1n,2n]:[0n,0n];
  assert.deepEqual(p.snapshot(),expected);
  const probe=p.reserve([1n,MAX-2n]);assert(probe);
  assert(!p.acknowledgeReclaim(rb));assert(p.acknowledgeReclaim(probe));
  assert.deepEqual(p.snapshot(),expected);
}
for(let i=0;i<64;i++)for(const fail of [false,true])for(const cb of [false,true])await run(fail,cb);
console.log('JS_POOL_PHASE_RACE_PASS histories=256 successful=128 quarantined=128 actors=512 callback_failures=128 peer_only_observations=256');
