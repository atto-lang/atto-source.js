import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {transpile_to_worker} from '../src/transpile-worker.mjs';
import {ScopedMailbox} from '../src/actor-adt-mailbox-v1.mjs';
import {encode} from '../src/actor-adt-data-wire-v1.mjs';

const fixture=readFileSync(new URL('./fixtures/dst-compiled-counter-v1.atto',import.meta.url),'utf8');
const source=fixture.replace('let int total = 0;','let int total = 9223372036854775806;');
const hash=s=>createHash('sha256').update(s).digest('hex');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const ids=[1n,2n].map(sender=>Object.freeze({sender,senderIncarnation:1n,sequence:1n,receiver:3n,receiverIncarnation:1n}));
const values=[2n,-2n];

// Two trusted host producer admission decisions race to the same compiled
// actor. This serial interleaving explores admission order, not OS-thread
// races or compiled sender actors. FIFO and guest checked arithmetic are real.
async function run(schedule,replay=null,repair=false){
  if(schedule.length>4)throw Error('budget');
  const program=repair?fixture:source;
  const artifact=transpile_to_worker(program);
  assert.equal(artifact.guest_abi,'atto.js.browser.actor-subset.v1');
  const identity={source:hash(program),module:hash(artifact.module_source)};
  if(replay&&!same(replay.identity,identity))throw Error('identity divergence');
  const mod=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(artifact.module_source));
  const guest=await mod.create_tenant({tenant:'admission-order',generation:1});
  await guest.on_message();
  const mailbox=new ScopedMailbox(3n,1n,2,30,2),sent=[false,false],decisions=[];
  let terminal='drained';
  for(let ordinal=0;ordinal<schedule.length;ordinal++){
    const head=mailbox.replayHead();
    const enabled=sent.flatMap((done,i)=>done?[]:['send'+(i+1)]);
    if(head.kind==='message')enabled.push('deliver'+String(head.id.sender));
    enabled.sort();
    const choice=schedule[ordinal],expected=replay?.decisions[ordinal];
    if(replay&&(!expected||expected.ordinal!==ordinal||!same(expected.enabled,enabled)||expected.choice!==choice))
      throw Error('decision divergence');
    if(!enabled.includes(choice))throw Error('illegal choice');
    let observed;
    if(choice.startsWith('send')){
      const i=Number(choice.at(-1))-1;
      mailbox.commit(mailbox.reserve(ids[i],encode({kind:'ok',value:values[i]})));
      sent[i]=true;
      observed={kind:'admitted',sender:i+1};
    }else{
      const item=mailbox.replayPoll(head);
      assert.equal(item.kind,'message');
      const buffer=new ArrayBuffer(8);
      new DataView(buffer).setBigInt64(0,item.value.value,true);
      try{
        const result=await guest.on_route({actor_id:1,wire_type:'i64',buffer});
        observed={kind:'return',stdout:result.stdout};
      }catch(error){
        if(error?.message!=='E_GUEST_PANIC_1'||error?.actor_failure?.kind!=='panic')throw error;
        observed={kind:'panic',code:error.message,actorType:error.actor_failure.actor_type};
        terminal='guest-panic';
      }
    }
    const decision={ordinal,enabled,choice,observed};
    if(expected&&!same(expected,decision))throw Error('observation divergence');
    decisions.push(decision);
    if(terminal==='guest-panic'){
      if(ordinal+1!==schedule.length)throw Error('extra steps after panic');
      break;
    }
  }
  if(terminal==='drained'&&(!sent.every(Boolean)||mailbox.stats().queued!==0))throw Error('incomplete drain');
  const trace={identity,decisions,terminal};
  if(replay&&!same(trace,replay))throw Error('terminal divergence');
  return trace;
}

test('same compiled guest and input multiset: opposite admission orders distinguish panic and success',async()=>{
  const failing=['send1','send2','deliver1'],passing=['send2','send1','deliver2','deliver1'];
  const a=await run(failing),b=await run(passing);
  assert.deepEqual(a.identity,b.identity);
  assert.equal(a.terminal,'guest-panic');
  assert.equal(b.terminal,'drained');
  assert.deepEqual(a.decisions.at(-1).observed,{kind:'panic',code:'E_GUEST_PANIC_1',actorType:'Counter'});
  assert.deepEqual(b.decisions.slice(2).map(d=>d.observed.stdout),['9223372036854775804\n','9223372036854775806\n']);
  assert.deepEqual(await run(failing,a),a);
  assert.deepEqual(await run(passing,b),b);
  const smaller=await run(['send1','deliver1']);
  assert.deepEqual(smaller.identity,a.identity);
  assert.deepEqual(smaller.decisions.at(-1).observed,a.decisions.at(-1).observed);
  assert.deepEqual(await run(['send1','deliver1'],smaller),smaller);
  await assert.rejects(run(['deliver1']),/illegal choice/);
  await assert.rejects(run(['send1']),/incomplete drain/);
  const changed=structuredClone(a);changed.decisions[1].enabled=[];
  await assert.rejects(run(failing,changed),/decision divergence/);
  await assert.rejects(run(failing,a,true),/identity divergence/);
  for(const order of [['send1','send2','deliver1','deliver2'],passing]){
    const repaired=await run(order,null,true);
    assert.equal(repaired.terminal,'drained');
    assert.equal(repaired.decisions.at(-1).observed.stdout,'0\n');
  }
  console.log('COMPILED_ADMISSION_ORDER_PASS same_build=1 panic=1 safe=1 reduced=2 repaired_orders=2');
});
