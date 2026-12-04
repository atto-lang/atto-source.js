import {create_execution_context} from '../src/unwind-context.mjs';
import {createWorkerControlLoop} from '../src/worker-control-loop.mjs';
async function regression(create_execution_context,createWorkerControlLoop){
 const ok=(x,m)=>{if(!x)throw Error(m)};
 let histories=0,callbacks=0,thenCalls=0,settlements=0;
 for(const driver of ["sync","legacy-async","scheduled"])for(const variant of ["resolved","hidden-then","hidden-catch","rejected-hidden","thenable"])for(const kind of ["return","raise"]){
  const c=create_execution_context({tenant_id:"t",actor_id:1,generation:1}),trace=[];
  const bad=()=>{
   if(variant==="thenable")return {then(){thenCalls++}};
   const p=variant==="rejected-hidden"?Promise.reject(Error("rejected")):Promise.resolve(1);
   if(variant==="hidden-then"||variant==="rejected-hidden")Object.defineProperty(p,"then",{value:0});
   if(variant==="hidden-catch")Object.defineProperty(p,"catch",{value:0});
   return p;
  };
  c.push_frame(1);c.register_defer(()=>{trace.push("outer");callbacks++});
  c.push_frame(2);c.register_defer(()=>{trace.push("inner");callbacks++;return bad()});
  const err=Error("original");let r;
  if(driver==="sync")r=kind==="return"?c.return_frame(1):c.dispatch_failure(kind,err);
  else if(driver==="legacy-async")r=await (kind==="return"?c.return_frame_async(1):c.dispatch_failure_async(kind,err));
  else{const turns=[],errors=[],loop=createWorkerControlLoop({maxSuspended:1,postTurn:f=>turns.push(f),onTurnError:e=>errors.push(e)});ok(loop.attachOwner("a",1),"attach");
   ok(kind==="return"?c.return_frame_scheduled(1,loop,"a",x=>r=x):c.dispatch_failure_scheduled(kind,err,loop,"a",x=>r=x),"admit");
   while(turns.length)turns.shift()();ok(!errors.length&&loop.stats.retainedOwners===0&&loop.retireOwner("a",1),"lease");loop.close();settlements++;}
  ok(r.kind==="unhandled"&&r.failure_kind==="host-fatal","promise not rejected");
  ok(r.error instanceof TypeError,"diagnostic type");
  ok(r.error.message===(driver==="scheduled"?"E_SCHEDULED_PROMISE_FORBIDDEN":"E_ASYNC_CLEANUP_UNSUPPORTED"),"diagnostic");
  ok(trace.join()==="inner,outer"&&c.depth===0,"drain");c.retire();histories++;
 }
 await Promise.resolve();ok(thenCalls===0,"arbitrary then invoked");
 return {histories,callbacks,settlements,thenCalls};
}
console.log(JSON.stringify(await regression(create_execution_context,createWorkerControlLoop)));
