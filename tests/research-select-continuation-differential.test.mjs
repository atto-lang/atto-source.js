// Differential test of actual host continuation runtime, not guest scheduler proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import {SelectContinuationFence} from '../src/select-continuation-fence.mjs';
function differential(Fence){
 const eq=(a,b,m)=>{if(a!==b)throw Error(m+": "+a+" != "+b);};
 const ops=["register","consume-first","claim-last","cancel-first","release-first","release-last","advance","close","register-stale"];
 function replay(trace){
  const fence=new Fence({maxTickets:2}),tickets=[],leases=[];
  let generation=1,closed=false;
  const pending=()=>tickets.filter(t=>t.active).length;
  const running=()=>leases.filter(t=>t.active).length;
  for(const op of trace){
   const first=tickets[0],last=tickets[tickets.length-1];
   const firstLease=leases[0],lastLease=leases[leases.length-1];
   switch(op){
    case "register":case "register-stale":{
     const want=op==="register"&&!closed&&pending()+running()<2;
     let actual;try{actual=fence.register(op==="register"?generation:generation-1);}catch{}
     eq(!!actual,want,"registration");
     if(want)tickets.push({actual,active:true,generation});
     break;
    }
    case "consume-first":{
     const want=!!first?.active&&!closed&&first.generation===generation;
     eq(fence.tryConsume(first?.actual),want,op);if(want)first.active=false;break;
    }
    case "claim-last":{
     const want=!!last?.active&&!closed&&last.generation===generation;
     const actual=fence.tryClaim(last?.actual);eq(actual!==null,want,op);
     if(want){last.active=false;leases.push({actual,active:true});}break;
    }
    case "cancel-first":if(first){eq(first.actual.close(),first.active,op);first.active=false;}break;
    case "release-first":case "release-last":{
     const l=op==="release-first"?firstLease:lastLease;
     if(l){eq(l.actual.close(),l.active,op);l.active=false;}break;
    }
    case "advance":{
     const want=!closed&&running()===0;
     eq(fence.advance(generation),want,op);
     if(want){generation++;for(const t of tickets)t.active=false;}break;
    }
    case "close":{
     eq(fence.close(),!closed,op);closed=true;for(const t of tickets)t.active=false;break;
    }
   }
   eq(fence.generation,generation,"generation");eq(fence.closed,closed,"closed");
   eq(fence.pendingTickets,pending(),"pending");eq(fence.executing,running(),"executing");
   eq(fence.retirementReady,closed&&pending()===0&&running()===0,"retirement");
   for(const t of tickets)eq(t.actual.active,t.active,"ticket liveness");
   for(const l of leases)eq(l.actual.active,l.active,"lease liveness");
   if(pending()+running()>2)throw Error("credit overflow");
  }
 }
 let traces=0,steps=0;
 function walk(trace){if(trace.length===5){replay(trace);traces++;steps+=trace.length;return;}for(const op of ops)walk([...trace,op]);}
 walk([]);
 eq(traces,59049,"trace count");eq(steps,295245,"step count");
 const edge=new Fence({generation:Number.MAX_SAFE_INTEGER-1,maxTickets:1});
 const old=edge.register();eq(edge.advance(Number.MAX_SAFE_INTEGER-1),true,"last advance");
 eq(edge.tryConsume(old),false,"stale at boundary");const current=edge.register();
 let exhausted=false;try{edge.advance(Number.MAX_SAFE_INTEGER);}catch(e){exhausted=/generation exhausted/.test(String(e));}
 eq(exhausted,true,"counter exhaustion");eq(edge.generation,Number.MAX_SAFE_INTEGER,"no wrap");
 eq(current.active,true,"failed advance leaves ticket active");eq(edge.tryConsume(current),true,"current ticket usable");
 return {traces,steps,boundaryControls:6};
}
test('two-credit lifecycle matches independent finite reference over all five-step traces',()=>{
 assert.deepEqual(differential(SelectContinuationFence),{traces:59049,steps:295245,boundaryControls:6});
});
