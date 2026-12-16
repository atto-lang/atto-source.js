// Standalone JS reference of Java #3497/#3499 and LLVM #2064; not guest/compiler integration.
function run(){
 const lanes=["DATA","CONTROL","CLEANUP"], domains=["SHARED","ISOLATED","UNTRUSTED"], phases=["RUNNING","FENCED","RETIRED"];
 const ops=["PURE","RETURN","CALL","INDIRECT_CALL","UNKNOWN","SEND","PULL","SPAWN","WRITE_STATE","NEW_IO","FENCE_CHILD","RESTART_CHILD","PUBLISH_COHORT","RELEASE_LOAN","RELEASE_PIN","SETTLE_IO","DROP_LOCAL"];
 const check=(x,msg)=>{if(!x)throw Error(msg)};
 function permits(l,o){
   if(!lanes.includes(l))return false;
   switch(o){
     case "PURE":case "RETURN":return true;
     case "SEND":case "PULL":case "SPAWN":case "WRITE_STATE":case "NEW_IO":return l==="DATA";
     case "FENCE_CHILD":case "RESTART_CHILD":case "PUBLISH_COHORT":return l==="CONTROL";
     case "RELEASE_LOAN":case "RELEASE_PIN":case "SETTLE_IO":case "DROP_LOCAL":return l!=="CONTROL";
     default:return false;
   }
 }
 const ins=(op,target=-1)=>({op,target});
 function verify(p,entry,lane){
   if(!lanes.includes(lane)||!Array.isArray(p)||p.length>4096||!Number.isInteger(entry)||entry<0||entry>=p.length)return false;
   const seen=new Set([entry]),q=[entry];let budget=65536;
   for(let k=0;k<q.length;k++){
     if(!Array.isArray(p[q[k]]))return false;
     for(const i of p[q[k]]){
       if(budget--===0||!i||typeof i!=="object")return false;
       if(i.op==="CALL"){
         if(!Number.isInteger(i.target)||i.target<0||i.target>=p.length)return false;
         if(!seen.has(i.target)){seen.add(i.target);q.push(i.target)}
       }else if(i.target!==-1||!permits(lane,i.op))return false;
     }
   }return true;
 }
 // Explicit ordinal matrix, independent of the switch classifier.
 const matrix=[
   [1,1,0,0,0,1,1,1,1,1,0,0,0,1,1,1,1],
   [1,1,0,0,0,0,0,0,0,0,1,1,1,0,0,0,0],
   [1,1,0,0,0,0,0,0,0,0,0,0,0,1,1,1,1]];
 let graph=0,bindings=0,accepted=0;
 for(const l of lanes)for(const a of ops)for(const b of ops){
   if(a==="CALL"||b==="CALL")continue;
   for(let shape=0;shape<8;shape++){
     const root=[ins(a)],child=[ins(b)];
     if(shape&1)root.push(ins("CALL",1));if(shape&2)child.push(ins("CALL",0));if(shape&4)child.push(ins("CALL",2));
     const row=matrix[lanes.indexOf(l)];
     check(verify([root,child,[ins("CALL",1)]],0,l)===Boolean(row[ops.indexOf(a)]&&(!(shape&1)||row[ops.indexOf(b)])),"graph");
     graph++;
   }
 }
 for(const l of lanes){
   check(!verify([[ins("CALL",1)]],0,l),"invalid target");
   check(!verify([[ins("CALL",-1)]],0,l),"negative target");
   check(!verify([],0,l),"empty program");
   check(!verify(Array.from({length:4097},()=>[]),0,l),"routine bound");
   check(!verify([Array(65537).fill(ins("PURE"))],0,l),"instruction bound");
   check(verify([Array(65536).fill(ins("PURE"))],0,l),"exact bound");
   const original=[ins("PURE")],snapshot=[original.map(x=>({...x}))];original[0].op="UNKNOWN";original.push(ins("UNKNOWN"));
   check(verify(snapshot,0,l),"snapshot");graph+=7;
 }
 const scope=(runtime,actor,generation,domain)=>({runtime,actor,generation,domain});
 function admits(bound,entry,actual,carrier,grant,phase,debt){
   if(!bound||!actual||!lanes.includes(entry)||!domains.includes(bound.domain)||!phases.includes(phase)||
       typeof bound.runtime!=="object"||!bound.runtime||typeof bound.actor!=="object"||!bound.actor||
       typeof bound.generation!=="bigint"||bound.generation<=0n||bound.generation>9223372036854775807n||
       typeof debt!=="boolean"||bound.runtime!==actual.runtime||bound.actor!==actual.actor||
       bound.generation!==actual.generation||bound.domain!==actual.domain||actual.domain!==carrier||
       entry!==grant||phase==="RETIRED")return false;
   return grant==="CLEANUP"?debt:phase==="RUNNING";
 }
 const r={},a={},rr={},aa={};
 for(const l of lanes)for(const d of domains){
   const bound=scope(r,a,1n,d);
   for(const runtime of [r,rr])for(const actor of [a,aa])for(const gen of [1n,2n])
   for(const actual of domains)for(const carrier of domains)for(const grant of lanes)for(const phase of phases)for(const debt of [false,true]){
     const expected=runtime===r&&actor===a&&gen===1n&&actual===d&&carrier===d&&grant===l&&phase!=="RETIRED"&&(l==="CLEANUP"?debt:phase==="RUNNING");
     const got=admits(bound,l,scope(runtime,actor,gen,actual),carrier,grant,phase,debt);
     check(got===expected,"binding");bindings++;if(got)accepted++;
   }
 }
 const b=scope(r,a,1n,"SHARED");
 const extra=[
   !verify([[ins("SEND")]],0,"CLEANUP"),
   !verify([[ins("PURE",0)]],0,"DATA"),
   !verify([[ins("INVALID")]],0,"DATA"),
   !verify([[ins("PURE")]],0,"INVALID"),
   !admits(scope(r,a,0n,"SHARED"),"DATA",scope(r,a,0n,"SHARED"),"SHARED","DATA","RUNNING",false),
   !admits(scope(r,a,1n,"INVALID"),"DATA",scope(r,a,1n,"INVALID"),"INVALID","DATA","RUNNING",false),
   !admits(b,"CLEANUP",b,"SHARED","CLEANUP","INVALID",true),
   !verify([[ins("CALL",0.5)]],0,"DATA"),
   !admits(scope(r,a,1,"SHARED"),"DATA",scope(r,a,1,"SHARED"),"SHARED","DATA","RUNNING",false),
   !admits(b,"CLEANUP",b,"SHARED","CLEANUP","RUNNING",1),
   !admits(scope(r,a,9223372036854775808n,"SHARED"),"DATA",scope(r,a,9223372036854775808n,"SHARED"),"SHARED","DATA","RUNNING",false),
   !verify([[null]],0,"DATA")
 ];check(extra.every(Boolean),"malformed input");check(graph===6165&&bindings===11664&&accepted===18,"census");
 return {scope:"HOST_REFERENCE_ONLY",graph,bindings,accepted,denied:bindings-accepted,extra:extra.length};
}
console.log(JSON.stringify(run()));
