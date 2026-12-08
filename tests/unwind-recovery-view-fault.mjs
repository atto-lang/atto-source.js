import {create_execution_context} from '../src/unwind-context.mjs';
import {createWorkerControlLoop} from '../src/worker-control-loop.mjs';
async function regression(create_execution_context,createWorkerControlLoop){
 const ok=(x,m)=>{if(!x)throw Error(m)};
 let histories=0,callbacks=0,retired=0;
 for(const driver of ["sync","async","scheduled"])for(const kind of ["throw","raise"])for(const depth of [2,4,8])for(const native of [false,true]){
  const c=create_execution_context({tenant_id:"t",actor_id:1,generation:1}),trace=[],initial=Error("original"),fault=Error("getter failed");
  Object.defineProperty(initial,"message",{get(){throw native?fault:17}});
  for(let i=0;i<depth;i++){c.push_frame(i);c.register_defer(()=>{trace.push(i);callbacks++});c.register_recover(()=>{throw Error("unexpected recover")});}
  let r;
  if(driver==="sync")r=c.dispatch_failure(kind,initial);
  else if(driver==="async")r=await c.dispatch_failure_async(kind,initial);
  else{
   const turns=[],errors=[],loop=createWorkerControlLoop({maxSuspended:1,postTurn:f=>turns.push(f),onTurnError:e=>errors.push(e)});ok(loop.attachOwner("a",1),"attach");
   ok(c.dispatch_failure_scheduled(kind,initial,loop,"a",x=>r=x),"admit");while(turns.length)turns.shift()();
   ok(errors.length===0&&loop.stats.retainedOwners===0,"scheduler lease");ok(loop.retireOwner("a",1),"retire owner");retired++;loop.close();
  }
  ok(r.kind==="unhandled"&&r.failure_kind==="host-fatal","terminal");
  ok(native?r.error===fault:r.error.message==="E_HOST_RECOVER_VIEW_FAILED","primary fault");
  ok(r.suppressed.length===1&&r.suppressed[0]===initial&&r.suppressed_kinds[0]===kind,"original identity");
  ok(trace.length===depth&&trace.every((x,i)=>x===depth-i-1)&&c.depth===0&&!c.unwind_busy,"full LIFO drain");c.retire();histories++;
 }
 return {histories,callbacks,retired};
}
console.log(JSON.stringify(await regression(create_execution_context,createWorkerControlLoop)));
