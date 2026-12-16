import {create_execution_context} from '../src/unwind-context.mjs';
import {createWorkerControlLoop} from '../src/worker-control-loop.mjs';
function regression(create_execution_context,createWorkerControlLoop){
 const ok=(x,m)=>{if(!x)throw Error(m)};
 let histories=0,denials=0,successful=0;
 for(const cap of [1,2,4])for(const count of [1,8,32])for(const retired of [false,true]){
  const turns=[],errors=[],loop=createWorkerControlLoop({maxSuspended:cap,postTurn:f=>turns.push(f),onTurnError:e=>errors.push(e)});ok(loop.attachOwner("a",1),"attach");
  const c=create_execution_context({tenant_id:"t",actor_id:1,generation:1});if(retired)c.retire();
  let ran=0,done=0;
  for(let i=0;i<count;i++){
   let caught=false;try{c.run_body_scheduled(()=>{ran++;return 7},loop,"a",()=>done++);}catch(e){ok(e.message==="E_NO_ACTIVE_FRAME","error identity");caught=true;}ok(caught,"empty body must reject synchronously");
   ok(turns.length===0&&loop.stats.retainedOwners===0&&loop.stats.ready===0&&!c.unwind_busy,"atomic rejection");denials++;
  }
  const d=create_execution_context({tenant_id:"t",actor_id:1,generation:1});d.push_frame(1);d.register_defer(()=>ran++);
  ok(d.run_body_scheduled(()=>{ran++;return 42},loop,"a",r=>{ok(r.kind==="returned"&&r.value===42,"result");done++;}),"valid body");
  while(turns.length)turns.shift()();ok(ran===2&&done===1&&errors.length===0&&loop.stats.retainedOwners===0,"valid settlement");
  d.retire();ok(loop.retireOwner("a",1),"retire");loop.close();ok(loop.stats.closed,"close");successful++;histories++;
 }
 return {histories,denials,successful};
}
console.log(JSON.stringify(regression(create_execution_context,createWorkerControlLoop)));
