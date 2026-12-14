import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {transpile_to_worker} from '../src/transpile-worker.mjs';
import {ScopedMailbox} from '../src/actor-adt-mailbox-v1.mjs';
import {encode} from '../src/actor-adt-data-wire-v1.mjs';

const source=readFileSync(new URL('./fixtures/dst-compiled-counter-v1.atto',import.meta.url),'utf8');
const digest=s=>createHash('sha256').update(s).digest('hex');
const logical=(receiver,sequence)=>({sender:1n,senderIncarnation:1n,sequence:BigInt(sequence),receiver:BigInt(receiver),receiverIncarnation:1n});
const key=id=>[id.sender,id.senderIncarnation,id.sequence,id.receiver,id.receiverIncarnation].map(String).join(':');
const sorted=(a,b)=>a.id.sequence<b.id.sequence?-1:a.id.sequence>b.id.sequence?1:0;

// Trusted test-owned serialized driver. The actual guest handler is emitted
// by the Atto compiler, not hand-written JS. Two independent tenant instances.
// This does not control production workers, I/O, timers or guest suspension.
async function run({choices, replay=null, faulty=false}) {
  if(!Array.isArray(choices)||choices.length>4)throw Error('choice budget');
  const program=faulty?source.replace('let int total = 0;','let int total = 9223372036854775806;'):source;
  const artifact=transpile_to_worker(program);
  assert.equal(artifact.guest_abi,'atto.js.browser.actor-subset.v1');
  const identity={source:digest(program),module:digest(artifact.module_source),abi:artifact.guest_abi};
  if(replay&&JSON.stringify(replay.identity)!==JSON.stringify(identity))throw Error('identity divergence');
  const mod=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(artifact.module_source));
  const guests=await Promise.all([1,2].map(n=>mod.create_tenant({tenant:'dst-'+n,generation:1})));
  for(const guest of guests)assert.deepEqual(await guest.on_message(),{value:'0',stdout:'',actors:1});
  const mailboxes=[1,2].map(n=>new ScopedMailbox(BigInt(n),1n,2,30,4));
  // A has a two-message FIFO; B has one message. All payloads originate in
  // actual mailbox admissions, not in the replay trace.
  for(const [receiver,sequence,value] of [[1,1,1n],[1,2,1n],[2,3,1n]]){
    const m=mailboxes[receiver-1];
    m.commit(m.reserve(logical(receiver,sequence),encode({kind:'ok',value})));
  }
  const decisions=[];
  let terminal='drained';
  for(let ordinal=0;ordinal<choices.length;ordinal++){
    const heads=mailboxes.map(m=>m.replayHead()).filter(x=>x.kind==='message').sort(sorted);
    const enabled=heads.map(h=>key(h.id)),selected=choices[ordinal];
    const expected=replay?.decisions[ordinal];
    if(replay&&(!expected||expected.ordinal!==ordinal||JSON.stringify(expected.enabled)!==JSON.stringify(enabled)||expected.selected!==selected))
      throw Error('decision divergence');
    const head=heads.find(h=>key(h.id)===selected);
    if(!head)throw Error('choice not enabled');
    const receiver=Number(head.id.receiver);
    const actual=mailboxes[receiver-1].replayPoll(head);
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
  if(terminal==='drained'&&mailboxes.some(m=>m.stats().queued!==0))throw Error('incomplete drain');
  const result={identity,decisions,terminal};
  if(replay&&JSON.stringify(replay)!==JSON.stringify(result))throw Error('terminal divergence');
  return result;
}
const A=key(logical(1,1)), B=key(logical(1,2)), C=key(logical(2,3));
test('compiled guest: all three legal FIFO schedules execute and replay exactly',async()=>{
  for(const choices of [[A,B,C],[A,C,B],[C,A,B]]){
    const trace=await run({choices});
    assert.equal(trace.terminal,'drained');
    const stdout=trace.decisions.map(d=>d.observation.stdout);
    assert.deepEqual(stdout,choices.map(c=>c===B?'2\n':'1\n'));
    assert.deepEqual(await run({choices,replay:trace}),trace);
  }
});
test('compiled negative fixture produces genuine checked arithmetic panic and minimized witness',async()=>{
  const failure=await run({choices:[C,A,B],faulty:true});
  assert.equal(failure.terminal,'guest-panic');
  assert.deepEqual(failure.decisions.at(-1).observation,{kind:'panic',code:'E_GUEST_PANIC_1',actorType:'Counter',receiver:1});
  assert.deepEqual(await run({choices:[C,A,B],faulty:true,replay:failure}),failure);
  // Fresh execution, same source/module identity and exact failure observation.
  const shorter=await run({choices:[A,B],faulty:true});
  assert.deepEqual(shorter.identity,failure.identity);
  assert.deepEqual(shorter.decisions.at(-1).observation,failure.decisions.at(-1).observation);
  assert.deepEqual(await run({choices:[A,B],faulty:true,replay:shorter}),shorter);
  await assert.rejects(run({choices:[B],faulty:true}),/not enabled/);
  await assert.rejects(run({choices:[A],faulty:true}),/incomplete drain/);
  await assert.rejects(run({choices:[A,B],replay:shorter}),/identity divergence/);
  const repaired=await run({choices:[A,B,C]});
  assert.equal(repaired.terminal,'drained');
});
test('compiled replay refuses tampered enabled sets, order, observations and prefixes',async()=>{
  const choices=[A,B,C],trace=await run({choices});
  for(const change of [
    x=>x.decisions[0].enabled.pop(),
    x=>x.decisions[0].enabled.reverse(),
    x=>x.decisions[0].selected=B,
    x=>x.decisions[0].ordinal=9,
    x=>x.decisions[0].observation.stdout='forged',
    x=>x.decisions.pop(),
    x=>x.decisions.push(x.decisions[0]),
    x=>x.terminal='guest-panic'
  ]){
    const forged=structuredClone(trace);change(forged);
    await assert.rejects(run({choices,replay:forged}),/divergence/);
  }
  await assert.rejects(run({choices:[A,B]}),/incomplete drain/);
  await assert.rejects(run({choices:[B,A,C]}),/not enabled/);
});
