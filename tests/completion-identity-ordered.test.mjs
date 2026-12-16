import test from 'node:test';
import assert from 'node:assert/strict';
import {SelectContinuationFence} from '../src/select-continuation-fence.mjs';
import {checkReceipt} from '../verification/CompletionIdentityHistoryReceipt.mjs';

// Same 15 operation triples as the shared continuation receipt checker.
// JS execution is serial on one event-loop lane; never claim thread overlap.
const scenarios=[[false,["claim0","cancel0","close"]],[false,["claim0","claim0","advance"]],[false,["claim0","claim1","close"]],[false,["claim0","advance","close"]],[false,["advance","advance","cancel1"]],[false,["cancel0","cancel1","advance"]],[true,["release","close","ready"]],[true,["release","advance","claim1"]],[true,["release","advance","close"]],[true,["close","ready","claim1"]],[false,["close","close","ready"]],[true,["release","cancel1","claim1"]],[true,["claim1","release","release"]],[false,["claim0","release","close"]],[true,["release","release","advance"]]];
const permutations=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
function actual(preclaim,ops,order){
  const f=new SelectContinuationFence({generation:1,maxTickets:2});
  const tickets=[f.register(1),f.register(1)];
  const original=preclaim?f.tryClaim(tickets[0]):null;
  if(preclaim)assert.ok(original);
  const leases=[],events=[];
  for(let k=0;k<order.length;k++){
    const i=order[k],op=ops[i];let result;
    if(op.startsWith('claim')){
      const lease=f.tryClaim(tickets[Number(op[5])]);result=lease!==null;
      if(lease)leases.push(lease);
    }else if(op.startsWith('cancel'))result=tickets[Number(op[6])].close();
    else if(op==='release')result=original?.close()??false;
    else if(op==='close')result=f.close();
    else if(op==='advance')result=f.advance(1);
    else if(op==='ready')result=f.retirementReady;
    else assert.fail('unknown operation');
    events[i]={op,begin:2*k,end:2*k+1,result};
  }
  const final={pending:tickets.map(x=>x.active),running:f.executing,generation:f.generation,closed:f.closed,original_active:original?.active??false};
  assert.equal(f.pendingTickets,final.pending.filter(Boolean).length);
  assert.equal(f.executing,leases.filter(x=>x.active).length+Number(final.original_active));
  assert.equal(f.retirementReady,final.closed&&final.running===0&&!final.pending.some(Boolean));
  const receipt={schema:'atto.completion.history.v1',preclaim,events,final};
  f.close();original?.close();for(const lease of leases)lease.close();
  assert.equal(f.retirementReady,true);
  return receipt;
}
test('actual serial JS continuation identity histories refine shared reference',()=>{
  let histories=0,wrongReturn=0,wrongFinal=0;
  for(const [pre,ops] of scenarios)for(const order of permutations){
    const r=actual(pre,ops,order);
    assert.equal(checkReceipt(r),true,JSON.stringify(r));histories++;
    const bad=structuredClone(r);bad.events[order[0]].result=!bad.events[order[0]].result;
    assert.equal(checkReceipt(bad),false);wrongReturn++;
    const invalid=structuredClone(r);invalid.final.generation=3-invalid.final.generation;
    assert.equal(checkReceipt(invalid),false);wrongFinal++;
  }
  assert.deepEqual([histories,wrongReturn,wrongFinal],[90,90,90]);
  console.log('JS_ORDERED_IDENTITY_PASS histories=90 operations=270 wrong_returns=90 wrong_finals=90');
});
