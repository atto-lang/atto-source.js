import { ProtocolSessionLedgerV1 as Ledger } from '../src/protocol-session-ledger-v1.mjs';
import assert from 'node:assert/strict';
const graph = [{from:'Start',request:'read',to:'Start',reply:'Ack'}];
const make = (limit=32n,cap=2) => new Ledger('Start','End',cap,limit,graph);
const ops=['admit','commit','stage','wrong','claim','settle','legacy-reply','legacy-cancel','abort'];
const next={
  prepared:{admit:['admitted',true],stage:['prepared','NOT_COMMITTED'],wrong:['prepared','WRONG_REPLY'],claim:['prepared','PENDING'],settle:['gone','NOT_ADMITTED']},
  admitted:{commit:['committed',true],stage:['admitted','NOT_COMMITTED'],wrong:['admitted','WRONG_REPLY'],claim:['admitted','PENDING'],settle:['gone','OUTCOME_UNKNOWN']},
  committed:{stage:['ready','STAGED'],wrong:['committed','WRONG_REPLY'],claim:['committed','PENDING'],settle:['gone','COMMITTED']},
  ready:{stage:['ready','ALREADY_STAGED'],wrong:['ready','WRONG_REPLY'],claim:['owned','CLAIMED'],settle:['gone','DISCARDED_REPLY']},
  owned:{abort:['gone',true]},gone:{}
};
const denied={admit:false,commit:false,stage:'INVALID_AUTHORITY',wrong:'INVALID_AUTHORITY',claim:'INVALID_AUTHORITY',settle:'INVALID_AUTHORITY','legacy-reply':null,'legacy-cancel':'REJECTED',abort:false};
let histories=0;
for(const initial of ['prepared','admitted','committed','ready'])
 for(const a of ops)for(const b of ops)for(const c of ops){
  const l=make(), peer=l.open(), h=l.open();
  const {kind,ticket:p}=l.prepare_arbitrated(h,'read');assert.equal(kind,'PREPARED');
  if(initial!=='prepared')assert(l.admit(p));
  if(initial==='committed'||initial==='ready')assert(l.commit(p));
  if(initial==='ready')assert.equal(l.stage_reply(p,'Ack'),'STAGED');
  let phase=initial,owner=null;
  for(const op of [a,b,c]){
    let actual;
    switch(op){
      case 'admit':actual=l.admit(p);break;
      case 'commit':actual=l.commit(p);break;
      case 'stage':actual=l.stage_reply(p,'Ack');break;
      case 'wrong':actual=l.stage_reply(p,'Wrong');break;
      case 'claim':{const r=l.claim_reply(p);actual=r.kind;if(r.kind==='CLAIMED'){assert.equal(owner,null);owner=r.handle;assert.equal(owner.state,'Start');}break;}
      case 'settle':actual=l.settle_await(p);break;
      case 'legacy-reply':actual=l.reply(p,'Ack');break;
      case 'legacy-cancel':actual=l.cancel_outcome(p);break;
      case 'abort':actual=l.abort(owner);break;
    }
    const [to,expected]=next[phase][op]??[phase,denied[op]];
    assert.equal(actual,expected,phase+' '+op);phase=to;
    const probe=l.open();
    if(phase==='gone'){assert(probe);assert(l.abort(probe));}
    else assert.equal(probe,null);
  }
  if(phase==='owned')assert(l.abort(owner));
  else if(phase!=='gone')assert.notEqual(l.settle_await(p),'INVALID_AUTHORITY');
  assert.equal(l.settle_await(p),'INVALID_AUTHORITY');
  assert(l.abort(peer));histories++;
}
for(const limit of [1n,2n,4n]){
 const l=make(limit,1);let h=l.open();
 for(let i=0n;i<limit;i++){
   const r=l.prepare_arbitrated(h,'read');assert.equal(r.kind,'PREPARED');
   assert(l.admit(r.ticket)&&l.commit(r.ticket));assert.equal(l.stage_reply(r.ticket,'Ack'),'STAGED');
   h=l.claim_reply(r.ticket).handle;assert(h);
 }
 assert.equal(l.prepare_outcome(h,'wrong').kind,'INVALID_TRANSITION');
 assert.equal(l.prepare_arbitrated(h,'read').kind,'RETIRED_ORDINAL');
 assert.equal(l.prepare_arbitrated(h,'read').kind,'INVALID_AUTHORITY');
}
const l=make(),peer=make(),h=l.open(),f=peer.open();
const {ticket:p}=l.prepare_arbitrated(h,'read');
assert.equal(l.prepare_outcome(f,'read').kind,'INVALID_AUTHORITY');
assert.equal(peer.stage_reply(p,'Ack'),'INVALID_AUTHORITY');
assert.equal(l.stage_reply({...p},'Ack'),'INVALID_AUTHORITY');
assert(l.restart());assert.equal(l.claim_reply(p).kind,'INVALID_AUTHORITY');
const legacy=l.prepare(l.open(),'read');assert(legacy);
assert.equal(l.stage_reply(legacy,'Ack'),'INVALID_AUTHORITY');
assert.equal(l.claim_reply(legacy).kind,'INVALID_AUTHORITY');
assert.equal(l.settle_await(legacy),'INVALID_AUTHORITY');assert(l.cancel(legacy));
assert.equal(histories,2916);
console.log('AWAIT_ARBITER_PASS histories=2916 HOST_ONLY');
