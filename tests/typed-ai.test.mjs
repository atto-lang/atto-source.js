import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compile} from '../src/compiler.mjs';
import {buildPlan,infer,validate,tool,retryable} from '../src/typed-ai.mjs';
const schema='define schema person as string name; i64 age; bool active; end';
const identity={object_id:'person',object_name:'person',fields:['name','age','active'].map(name=>({id:name,name}))};
const plan=buildPlan(schema,identity,'Extract {text}',{text:'string'},{suspends:true,inference:true});
const input={text:'Alice'};
const good='{"name":"Alice","age":42,"active":true}';
function provider(parts, opts={}) {
  let closed=0;
  return {local: opts.local??true, get closed(){return closed},open(){
    let i=0;return {async next(){if(opts.fail)throw retryable;if(opts.hang)return new Promise(()=>{});
      return i<parts.length?{value:parts[i++],done:false}:{done:true}},close(){closed++}}
  }};
}
test('schema and prompt admission',()=>{
  assert.throws(()=>buildPlan(schema,identity,'{missing}',{text:'string'},{suspends:true,inference:true}));
  assert.throws(()=>buildPlan(schema,identity,'{text}',{text:'string'},{pure:true}));
  assert.match(plan.render({text:'"test"'}),/\\"test\\"/);
});
test('compiler-produced guest consumes decoded exact integer', async()=>{
  const r=await infer(plan,input,[provider([good])]);
  const js=compile('pub fnc process(int age): int { return age + 1; }');
  const guest=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
  assert.equal(guest.process(r.value.age),43n);
});
for(const bad of ['{}','{"name":"x","age":1,"age":2,"active":true}',good+'x',good.replace('42','9223372036854775808'),good.replace('42','1.2'),good.replace('42','"42"'),good.replace('Alice','\\ud800'),good.replace('true','null'),good.replace('name','extra'),good.slice(0,-1),good.replace('true}','true,}')]){
  test('reject '+bad,async()=>{const p=provider([bad]);await assert.rejects(infer(plan,input,[p]));assert.equal(p.closed,1)});
}
test('explicit repair only',async()=>{
  const r=await infer(plan,input,[provider([good.replace('true}','true,}')])],{recover:true});
  assert.equal(r.repaired,true);
});
test('every stream split matches whole result',async()=>{
  for(let i=1;i<good.length;i++){
    const p=provider([good.slice(0,i),good.slice(i)]);
    const r=await infer(plan,input,[p]);assert.equal(r.value.age,42n);assert.equal(p.closed,1);
  }
});
test('partial cannot become validated',async()=>{
  let seen=0;await infer(plan,input,[provider([good.slice(0,18),good.slice(18)])],{partial(p){seen++;assert.throws(()=>validate(p,()=>true))}});assert.equal(seen,2);
});
test('retry, accounting and cleanup',async()=>{
  const p=provider([],{fail:true}),q=provider([good]);
  assert.equal((await infer(plan,input,[p,q],{attempts:2})).attempt,2);
  assert.equal(p.closed+q.closed,2);
  await assert.rejects(infer(plan,input,[provider([good])],{limit:10}),/budget/);
});
test('deadline closes stalled provider',async()=>{
  const p=provider([],{hang:true});await assert.rejects(infer(plan,input,[p],{timeout:5}),/deadline/);assert.equal(p.closed,1);
});
test('cancel closes stalled provider',async()=>{
  const p=provider([],{hang:true}),c=new AbortController();
  const pending=infer(plan,input,[p],{signal:c.signal});c.abort();await assert.rejects(pending,/cancelled/);assert.equal(p.closed,1);
});
test('network denied and fabricated plans denied',async()=>{
  await assert.rejects(infer(plan,input,[provider([good],{local:false})]),/network/);
  await assert.rejects(infer({...plan},input,[provider([good])]),/plan/);
});
test('assurance and capability, duplicate effects',async()=>{
  const r=await infer(plan,input,[provider([good])]),policy=v=>v.age>=18n;
  const token=validate(r,policy),grant={live:true};let calls=0;
  const invoke=tool(plan,grant,policy,async()=>++calls,1);
  await assert.rejects(invoke({},'a',token),/denied/);
  await assert.rejects(invoke(grant,'a',r),/denied/);
  assert.equal(await invoke(grant,'a',token),1);
  assert.equal(await invoke(grant,'a',token),1);
  await assert.rejects(invoke(grant,'b',token),/capacity/);
  grant.live=false;await assert.rejects(invoke(grant,'a',token),/denied/);
});
test('distinct plan identity blocks cross-domain tokens',async()=>{
  const another=buildPlan(schema,identity,'Extract {text}',{text:'string'},{suspends:true,inference:true});
  assert.equal(another.canonical,plan.canonical);
  const policy=()=>true,grant={live:true};
  const token=validate(await infer(another,input,[provider([good])]),policy);
  const invoke=tool(plan,grant,policy,async()=>{throw Error('must not execute')});
  await assert.rejects(invoke(grant,'a',token),/denied/);
});
test('uncertain external effect cannot be retried automatically',async()=>{
  const policy=()=>true,grant={live:true};
  const token=validate(await infer(plan,input,[provider([good])]),policy);
  let calls=0;
  const invoke=tool(plan,grant,policy,async()=>{calls++;throw Error('unknown outcome')});
  await assert.rejects(invoke(grant,'a',token),/unknown outcome/);
  await assert.rejects(invoke(grant,'a',token),/uncertain_or_conflict/);
  assert.equal(calls,1);
});
test('fallback does not replenish byte credit',async()=>{
  const p={local:true,open(){let first=true;return {async next(){if(first){first=false;return {value:'{',done:false}}throw retryable},close(){}}}};
  await assert.rejects(infer(plan,input,[p,provider([good])],{attempts:2,limit:good.length}),/budget/);
});
