import {create_execution_context} from '../src/unwind-context.mjs';
import {createWorkerControlLoop} from '../src/worker-control-loop.mjs';
// Host deterministic event-loop schedules, not parallel workers or compiled guests.
function regression(create_execution_context,createWorkerControlLoop){
 const check=(x,m)=>{if(!x)throw Error(m)};
 let histories=0,settlements=0,staleDenials=0,ownerRetirements=0;
 for(const kind of ["defer","recover"])for(const first of [false,true])for(const publication of ["none","success","failure"])for(const faultMode of ["throw","thenable","hidden-promise"])for(const cap of [1,4]){
   const turns=[],errors=[],done=[],trace=[],loop=createWorkerControlLoop({maxSuspended:cap,maxReady:cap,postTurn:f=>turns.push(f),onTurnError:e=>errors.push(e)});
   check(loop.attachOwner("a",1),"attach");const c=create_execution_context({tenant_id:"t",actor_id:1,generation:1}),fault=Error("arm fault"),original=Error("original");
   let wake,fail,ran=0,thenCalls=0;
   const invalid=()=>c.suspend_step((ok,no)=>{
      wake=ok;fail=no;
      if(publication==="success")check(ok(1),"inline success");
      if(publication==="failure")check(no(fault),"inline failure");
      if(faultMode==="throw")throw fault;
      if(faultMode==="thenable")return {then(){thenCalls++}};
      const p=Promise.resolve(1);Object.defineProperty(p,"then",{value:0});return p;
   },()=>{ran++},()=>{ran++});
   const handler=()=>first?c.suspend_step(ok=>{check(ok(1),"first wake")},()=>{trace.push("first");return invalid()}):invalid();
   c.push_frame(1);c.register_defer(()=>trace.push("outer"));
   c.push_frame(2);
   if(kind==="defer")c.register_scheduled_defer(handler);else c.register_scheduled_recover(handler);
   const publish=r=>{done.push(r);check(!loop.retireOwner("a",1),"lease during publication")};
   check(kind==="defer"?c.return_frame_scheduled(7,loop,"a",publish):c.dispatch_failure_scheduled("raise",original,loop,"a",publish),"admit");
   let ticks=0;while(turns.length){check(++ticks<=12,"unexpected scheduling loop");turns.shift()()}
   check(done.length===1&&done[0].kind==="unhandled"&&done[0].failure_kind==="host-fatal","terminal once");
   check(faultMode==="throw"?done[0].error===fault:done[0].error.message==="E_SCHEDULED_PROMISE_FORBIDDEN","fault identity");
   check(trace.join() === (first?"first,outer":"outer")&&c.depth===0&&!c.unwind_busy&&ran===0&&thenCalls===0,"sealed drain");
   check(errors.length===0&&loop.stats.retainedOwners===0&&loop.stats.suspended===0&&loop.stats.ready===0,"scheduler credit");
   check(!wake(2)&&!fail(fault),"late completion");staleDenials+=2;
   c.retire();check(loop.retireOwner("a",1),"owner retire");check(loop.attachOwner("a",2),"new generation");
   check(!wake(3)&&!fail(fault),"old generation completion");staleDenials+=2;
   check(loop.retireOwner("a",2),"new retire");loop.close();ownerRetirements+=2;settlements++;histories++;
 }
 return {histories,settlements,staleDenials,ownerRetirements};
}
console.log(JSON.stringify(regression(create_execution_context,createWorkerControlLoop)));
