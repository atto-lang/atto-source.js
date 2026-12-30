import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {transpile_to_worker} from '../src/transpile-worker.mjs';
import {ScopedReplayScheduler} from '../src/actor-adt-mailbox-v1.mjs';
import {encode} from '../src/actor-adt-data-wire-v1.mjs';

const source=readFileSync(new URL('./fixtures/dst-compiled-counter-v1.atto',import.meta.url),'utf8');
const digest=s=>createHash('sha256').update(s).digest('hex');
const logical=(receiver,sequence)=>({sender:1n,senderIncarnation:1n,sequence:BigInt(sequence),receiver:BigInt(receiver),receiverIncarnation:1n});
const key=id=>[id.sender,id.senderIncarnation,id.sequence,id.receiver,id.receiverIncarnation].map(String).join(':');

// Trusted test-owned serialized driver. The actual guest handler is emitted
// by the Atto compiler, not hand-written JS. Two independent tenant instances.
// This does not control production workers, I/O, timers or guest suspension.
export async function run({choices, replay=null, faulty=false}) {
  if(!Array.isArray(choices)||choices.length>4)throw Error('choice budget');
  const program=faulty?source.replace('let int total = 0;','let int total = 9223372036854775806;'):source;
  const artifact=transpile_to_worker(program);
  assert.equal(artifact.guest_abi,'atto.js.browser.actor-subset.v1');
  const identity={source:digest(program),module:digest(artifact.module_source),abi:artifact.guest_abi};
  if(replay&&JSON.stringify(replay.identity)!==JSON.stringify(identity))throw Error('identity divergence');
  const mod=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(artifact.module_source));
  const guests=await Promise.all([1,2].map(n=>mod.create_tenant({tenant:'dst-'+n,generation:1})));
  for(const guest of guests)assert.deepEqual(await guest.on_message(),{value:'0',stdout:'',actors:1});
  // Private preloaded mailboxes, independently derived eligible heads, and
  // fail-sticky dispatch admission are owned by the shared host gate.
  const value={kind:'ok',value:1n};
  const scheduler=new ScopedReplayScheduler([1,2].map(receiver=>({
    receiver:BigInt(receiver),incarnation:1n,slots:2,capacity:30,budget:4,
    records:(receiver===1?[1,2]:[3]).map(sequence=>({
      id:logical(receiver,sequence),frame:encode(value),commit:true
    }))
  })),3);
  const decisions=[];
  let terminal='drained';
  for(let ordinal=0;ordinal<choices.length;ordinal++){
    const ids=scheduler.enabled();
    const enabled=ids.map(key),selected=choices[ordinal];
    const expected=replay?.decisions[ordinal];
    if(replay&&(!expected||expected.ordinal!==ordinal||JSON.stringify(expected.enabled)!==JSON.stringify(enabled)||expected.selected!==selected))
      throw Error('decision divergence');
    const id=ids.find(h=>key(h)===selected);
    if(!id)throw Error('choice not enabled');
    const receiver=Number(id.receiver);
    const actual=scheduler.step(ordinal,ids,id,value);
    assert.equal(actual.kind,'message');
    const buffer=new ArrayBuffer(8);
    new DataView(buffer).setBigInt64(0,actual.value.value,true);
    let observation;
    try{
      const result=await guests[receiver-1].on_route({actor_id:1,wire_type:'i64',buffer});
      observation={kind:'return',value:result.value,stdout:result.stdout,actors:result.actors};
    }catch(error){
      if(error?.message!=='E_GUEST_PANIC_1'||error?.actor_failure?.kind!=='panic')throw error;
      observation={kind:'panic',code:error.message,actorType:error.actor_failure.actor_type,receiver};
      terminal='guest-panic';
    }
    const decision={ordinal,enabled,selected,observation};
    if(expected&&JSON.stringify(expected)!==JSON.stringify(decision))throw Error('observation divergence');
    decisions.push(decision);
    if(terminal==='guest-panic'){
      if(ordinal+1!==choices.length)throw Error('extra steps after panic');
      break;
    }
  }
  if(terminal==='drained'){
    if(scheduler.consumed()!==3||scheduler.enabled().length!==0)throw Error('incomplete drain');
    scheduler.finish();
  }
  const result={identity,decisions,terminal};
  if(replay&&JSON.stringify(replay)!==JSON.stringify(result))throw Error('terminal divergence');
  return result;
}
export const A=key(logical(1,1)), B=key(logical(1,2)), C=key(logical(2,3));
