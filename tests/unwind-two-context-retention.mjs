import {create_execution_context} from '../src/unwind-context.mjs';
import {createWorkerControlLoop} from '../src/worker-control-loop.mjs';
// Host logical interleaving only; no compiled guest or parallel Worker claim.
function twoContextTest(create_execution_context,createWorkerControlLoop){
 const require=(ok,msg)=>{if(!ok)throw Error(msg)};
 let histories=0,denials=0,settlements=0;
 for(let same of [false,true])for(let first of [0,1])for(let cancel of [-1,0,1])for(let round=0;round<16;round++){
  const turns=[],errors=[],trace=[[],[]],done=[],wake=[],stop=Error("cancel");
  const loop=createWorkerControlLoop({maxOwners:2,maxSuspended:2,maxReady:2,postTurn:f=>turns.push(f),onTurnError:e=>errors.push(e)});
  const owners=["a",same?"a":"b"];require(loop.attachOwner("a",1),"attach a");if(!same)require(loop.attachOwner("b",1),"attach b");
  const ctx=[0,1].map(i=>create_execution_context({tenant_id:"t",actor_id:same?1:i+1,generation:1}));
  const drain=()=>{let count=0;while(turns.length){require(++count<=16,"unbounded scheduling");turns.shift()();}require(!errors.length,"host error");};
  for(let i=0;i<2;i++){
   const c=ctx[i];c.push_frame(1);c.register_defer(()=>trace[i].push("outer"));
   c.register_scheduled_defer(()=>{trace[i].push("enter");return c.suspend_step(ok=>{wake[i]=ok;},v=>trace[i].push(v));});
   require(c.return_frame_scheduled(40+i,loop,owners[i],r=>{done[i]=r;require(!loop.retireOwner(owners[i],1),"premature publication retirement");denials++;}),"admit");
  }
  drain();require(wake.every(x=>typeof x==="function")&&wake.length===2,"both parked");require(loop.stats.retainedOwners===2,"credits");
  const third=create_execution_context({tenant_id:"t",actor_id:3,generation:1});third.push_frame(1);third.register_scheduled_defer(()=>{});
  require(!third.return_frame_scheduled(3,loop,"a",()=>{}),"overcommit");require(third.depth===1&&!third.unwind_busy,"denial atomicity");denials++;
  for(const o of new Set(owners)){require(!loop.retireOwner(o,1),"retire live");denials++;}
  if(cancel>=0)require(ctx[cancel].request_cancel(stop),"cancel request");
  for(const i of [first,1-first]){
   const other=1-i;require(wake[i](100+i),"wake");require(!wake[i](999),"duplicate wake");denials++;drain();
   require(done[i]!==undefined&&trace[i].join(",")==="enter,"+(100+i)+",outer","trace");
   require(cancel===i?done[i].failure_kind==="cancel"&&done[i].error===stop:done[i].value===40+i,"outcome");settlements++;
   require(!ctx[i].unwind_busy,"busy after settle");ctx[i].retire();
   if(i===first){require(done[other]===undefined&&ctx[other].unwind_busy,"sibling settled");require(loop.stats.retainedOwners===1,"sibling credit");require(!loop.retireOwner(owners[other],1),"retire sibling");denials++;if(!same)require(loop.retireOwner(owners[i],1),"retire completed owner");}
  }
  require(loop.stats.retainedOwners===0,"credit leak");require(loop.retireOwner(owners[1-first],1),"final retire");loop.close();require(loop.stats.closed,"close");histories++;
 }
 return {histories,settlements,denials};
}
console.log(JSON.stringify(twoContextTest(create_execution_context,createWorkerControlLoop)));
