// Shared bounded abstract ticket/lease oracle; production JS import supplied by caller.
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
const { SelectContinuationFence: Fence } = await import(pathToFileURL(process.argv[2]).href);
let transitions=0;
const TRACES=32768, DEPTH=5;
for(let trace=0;trace<TRACES;trace++){
 const fence=new Fence({generation:1,maxTickets:2});
 const foreign=new Fence({generation:1,maxTickets:2});
 const foreignTicket=foreign.register(1);
 let code=trace, generation=1, closed=false;
 const tickets=[], leases=[];
 for(let i=0;i<DEPTH;i++){
  const action=code%8;code=Math.floor(code/8);
  const pending=tickets.filter(t=>t.live).length;
  switch(action){
   case 0:
    if(closed||pending+leases.length===2)assert.throws(()=>fence.register(generation));
    else tickets.push({ticket:fence.register(generation),live:true});
    break;
   case 1:case 2:{
    const t=tickets[action===1?0:Math.max(0,tickets.length-1)];
    if(t){const lease=fence.tryClaim(t.ticket);assert.equal(lease!==null,t.live&&!closed);
      if(lease){assert.equal(lease.generation,generation);leases.push(lease);t.live=false;}}
    break;
   }
   case 3:if(tickets.length){assert.equal(tickets[0].ticket.close(),tickets[0].live);tickets[0].live=false;}break;
   case 4:{const lease=leases.pop();if(lease)assert.equal(lease.close(),true);break;}
   case 5:{const allowed=!closed&&leases.length===0;assert.equal(fence.advance(generation),allowed);
     if(allowed){generation++;for(const t of tickets)t.live=false;}break;}
   case 6:assert.equal(fence.close(),!closed);closed=true;for(const t of tickets)t.live=false;break;
   case 7:assert.equal(fence.tryClaim(foreignTicket),null);assert.equal(foreign.pendingTickets,1);
     assert.throws(()=>fence.register(generation+1));break;
  }
  const p=tickets.filter(t=>t.live).length;
  assert.equal(fence.pendingTickets,p);assert.equal(fence.executing,leases.length);
  assert.ok(p+leases.length<=2);
  assert.equal(fence.retirementReady,closed&&p===0&&leases.length===0);
  transitions++;
 }
 for(const lease of leases)lease.close();
 fence.close();foreign.close();
}
assert.equal(transitions,163840);
console.log('CONTINUATION_FENCE_REFINEMENT traces=32768 transitions=163840');
