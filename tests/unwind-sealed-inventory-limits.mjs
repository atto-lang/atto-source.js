import {create_execution_context} from '../src/unwind-context.mjs';
// Actual trusted-host limits and refund checks, not compiled guest evidence.
function verifyInventory(create){
 const ok=(x,m)=>{if(!x)throw Error(m)};
 let histories=0,callbacks=0,denials=0,reused=0;
 const no=(f,re)=>{try{f()}catch(e){ok(re.test(e.message),"unexpected "+e.message);denials++;return}throw Error("unexpected acceptance")};
 for(const depth of [1,2,8,128])for(const mode of ["return","panic","raise","throw"]){
  const c=create({tenant_id:"t",actor_id:1,generation:1}), trace=[],expected=[],per=1024/depth,err=Error("original");
  for(let i=0;i<depth;i++){c.push_frame(i);for(let j=0;j<per;j++){
    if(j%4<2)c.register_defer(()=>{trace.push("d"+i+":"+j);callbacks++;if(j===0){no(()=>c.push_frame(99),/E_UNWIND_REENTRANT/);no(()=>c.register_defer(()=>{}),/E_UNWIND_REENTRANT/);}});
    else if(j%4===2)c.register_recover((_,cursor)=>{trace.push("r"+i+":"+j);callbacks++;cursor.next();});
    else c.register_catch(Error,()=>{trace.push("c"+i+":"+j);callbacks++;return 42;});
  }}
  no(()=>c.register_defer(()=>{}),/E_UNWIND_REGISTRATION_LIMIT/);
  no(()=>c.register_recover(()=>{}),/E_UNWIND_REGISTRATION_LIMIT/);
  no(()=>c.register_catch(Error,()=>{}),/E_UNWIND_REGISTRATION_LIMIT/);
  if(depth===128)no(()=>c.push_frame(999),/E_UNWIND_FRAME_LIMIT/);
  if(mode==="throw"){const r=c.dispatch_failure("throw",err);ok(r.kind==="caught"&&r.value===42&&r.error===err&&c.depth===depth,"catch retention");expected.push("c"+(depth-1)+":"+(per-1));no(()=>c.register_defer(()=>{}),/E_UNWIND_REGISTRATION_LIMIT/);}
  if(mode==="return"||mode==="throw"){for(let i=depth-1;i>=0;i--){const r=c.return_frame(i);ok(r.kind==="returned"&&r.value===i&&c.depth===i,"return");}}
  else{const r=c.dispatch_failure(mode,err);ok(r.kind==="unhandled"&&r.failure_kind===mode&&r.error===err,"failure");}
  for(let i=depth-1;i>=0;i--){for(let j=per-1;j>=0;j--)if(j%4<2)expected.push("d"+i+":"+j);if(mode==="raise")for(let j=per-1;j>=0;j--)if(j%4===2)expected.push("r"+i+":"+j);}
  ok(trace.length===expected.length&&trace.every((x,i)=>x===expected[i]),"trace mismatch");ok(c.depth===0&&!c.unwind_busy,"drain");
  c.push_frame(7);for(let j=0;j<1024;j++)c.register_defer(()=>{reused++;});no(()=>c.register_defer(()=>{}),/E_UNWIND_REGISTRATION_LIMIT/);ok(c.return_frame(7).value===7,"refund");c.retire();histories++;
 }
 return {histories,callbacks,denials,reused};
}
console.log(JSON.stringify(verifyInventory(create_execution_context)));
