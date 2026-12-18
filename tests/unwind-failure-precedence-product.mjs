import {create_execution_context} from '../src/unwind-context.mjs';
// Host-only regression for existing precedence and bounded diagnostic policy.
function verifyFailurePrecedence(create){
 const kinds=["throw","raise","panic","cancel","host-fatal"], signals=["throw","raise","panic","cancel","host-fatal","none"];
 const rank={throw:1,raise:2,panic:3,cancel:4,"host-fatal":5};
 const ok=(b,m)=>{if(!b)throw Error(m)};
 let cases=0,callbacks=0,overflow=0;
 for(const initial of kinds)for(const a of signals)for(const b of signals)for(const c of signals){
   const ctx=create({tenant_id:"t",actor_id:1,generation:1}), order=[], errors=[Error("initial"),Error("inner"),Error("middle"),Error("outer")];
   const values=[a,b,c];let expected=initial,primary=errors[0],suppressed=[],suppressedKinds=[];
   // Independent oracle: cleanup errors escalate recoverable failure signals.
   for(let i=0;i<3;i++){const x=values[i];if(x==="none")continue;const k=x==="throw"||x==="raise"?"panic":x;
     if(rank[k]>rank[expected]){suppressed.push(primary);suppressedKinds.push(expected);primary=errors[i+1];expected=k;}
     else {suppressed.push(errors[i+1]);suppressedKinds.push(k);}
   }
   for(let i=2;i>=0;i--){ctx.push_frame(i);ctx.register_defer(()=>{order.push(i);callbacks++;const k=values[i];if(k==="none")return;if(k==="host-fatal")throw errors[i+1];ctx.signal_failure(k,errors[i+1]);});}
   const result=ctx.dispatch_failure(initial,errors[0]);
   ok(result.kind==="unhandled"&&result.failure_kind===expected&&result.error===primary,"primary");
   ok(result.suppressed.length===suppressed.length&&result.suppressed.every((x,i)=>x===suppressed[i])&&result.suppressed_kinds.join()===suppressedKinds.join(),"suppression order");
   ok(order.join()==="0,1,2"&&ctx.depth===0&&!ctx.unwind_busy,"drain");ctx.retire();cases++;
 }
 for(const initial of kinds){const ctx=create({tenant_id:"t",actor_id:1,generation:1});ctx.push_frame(1);const cause=Error("initial"),es=Array.from({length:40},(_,i)=>Error(String(i)));for(let i=39;i>=0;i--)ctx.register_defer(()=>{callbacks++;ctx.signal_failure("panic",es[i]);});const r=ctx.dispatch_failure(initial,cause);
   const primaryChanges=rank[initial]<rank.panic;
   ok(r.error===(primaryChanges?es[0]:cause),"overflow primary");
   ok(r.suppressed.length===16&&r.suppressed_overflow===24,"overflow count");
   ok(r.suppressed[0]===(primaryChanges?cause:es[0])&&r.suppressed[15]===es[15],"overflow order");ctx.retire();overflow++;
 }
 return {cases,callbacks,overflow};
}
console.log(JSON.stringify(verifyFailurePrecedence(create_execution_context)));
