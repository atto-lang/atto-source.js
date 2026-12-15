import test from 'node:test';
import {createRequiredOperationScope} from '../src/required-operation-scope-v1.mjs';
async function scopeTests(){
 const check=(v,m)=>{if(!v)throw Error(m);};
 const rejects=(f,msg)=>{let caught=false;try{f();}catch(e){caught=e.message===msg;}check(caught,"expected "+msg);};
 let count=0;
 {
  const s=createRequiredOperationScope(2), a=s.admit();
  const done=s.seal();check(s.seal()===done,"stable drain");
  rejects(()=>s.admit(),"E_SCOPE_CLOSED");
  const b=a.admitChild();check(s.pending===2,"descendant admission");
  rejects(()=>a.admitChild(),"E_OPERATION_QUOTA");
  check(!a.retire(),"no premature retirement");
  check(a.settle("ok")&&!a.settle("ok"),"settle exactly once");
  rejects(()=>a.admitChild(),"E_SCOPE_CLOSED");
  check(a.retire()&&!a.retire()&&!s.drained,"physical debt");
  check(b.settle("cancelled")&&!s.drained,"logical settlement alone");
  check(b.retire()&&s.drained,"all retired");
  check((await done).failures===0,"drain result");count++;
 }
 {
  const s=createRequiredOperationScope(2),a=s.admit(),b=s.admit();
  const f=new Error("fault1"),g=new Error("fault2");
  a.settle("fault",f);b.settle("fault",g);
  a.retire();b.retire();const d=await s.seal();
  check(d.failures===2&&d.firstFailure===f,"fault count and first fault");count++;
 }
 {
  const s=createRequiredOperationScope(1);
  const a=s.admit();rejects(()=>a.settle("invalid"),"invalid outcome");
  check(a.settle("ok")&&a.retire(),"invalid outcome did not settle");
  const b=s.admit();check(b.settle("ok")&&b.retire(),"quota reused");
  await s.seal();count++;
 }
 {
  const s=createRequiredOperationScope();check((await s.seal()).failures===0&&s.drained,"empty scope drains");count++;
 }
 return count;
}
test('required operation scope admission, settlement and physical drain',async()=>{if(await scopeTests()!==4)throw Error('missing test group');});
