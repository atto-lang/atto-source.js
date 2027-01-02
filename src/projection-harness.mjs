import assert from 'node:assert/strict';
import {emitProjectedCall,projectedWrapperPlans} from './projected-wrapper-v1.mjs';
const values=[-2n,0n,2n];
let cases=0,failures=0,duplicate=0,dropped=0;
for(let i=0;i<3;i++)for(let j=0;j<3;j++) {
  const plan={target:0,slots:[i,j]};
  const emitted=emitProjectedCall(plan,['produce(0)','produce(1)','produce(2)']);
  for(const a of values)for(const b of values)for(const c of values)for(let mask=0;mask<8;mask++){
    const input=[a,b,c];
    const evaluate=fn=>{
      const trace=[];
      const produce=k=>{trace.push(k);if(mask&(1<<k))throw Error('trap'+k);return input[k];};
      const check=v=>{assert.equal(typeof v,'bigint');return v;};
      const target=(x,y)=>x-y;
      try{return {value:fn(produce,check,target),trace};}catch(e){return {failure:e.message,trace};}
    };
    const baseline=evaluate((produce,check,target)=>{
      const slots=[produce(0),produce(1),produce(2)];slots.forEach(check);return target(slots[i],slots[j]);
    });
    const optimized=evaluate(new Function('produce','_check','_f0','return '+emitted));
    assert.deepEqual(optimized,baseline);
    cases++;if(baseline.failure)failures++;if(i===j)duplicate++;if(new Set([i,j]).size<3)dropped++;
  }
}
const param=index=>({kind:'param',index});
const call=(target,args)=>({kind:'call',target,args});
const fn=(pub,params,body)=>({module:null,kind:'fnc',pub,params,body});
const p={sourceNamespace:null,modules:[],functions:[fn(false,['a','b'],{kind:'binary',op:'-',left:param(0),right:param(1)}),fn(false,['a','b','c'],call(0,[param(2),param(0)])),fn(true,[],call(1,[{kind:'int',value:'2'},{kind:'int',value:'0'},{kind:'int',value:'44'}]))]};
assert.deepEqual([...projectedWrapperPlans(p)],[[1,{target:0,slots:[2,0]}]]);
assert.equal(projectedWrapperPlans({...p,functions:p.functions.map((f,i)=>i===1?{...f,pub:true}:f)}).size,0);
assert.throws(()=>projectedWrapperPlans({...p,modules:['other']}),/E_PROJECTED_WRAPPER_PROFILE/);
assert.throws(()=>projectedWrapperPlans({...p,functions:p.functions.map((f,i)=>i===0?{...f,body:{kind:'binary',op:'/',left:param(0),right:param(1)}}:f)}),/E_PROJECTED_WRAPPER_PROFILE/);
console.log(`PROJECTED_WRAPPER_EMITTER_PASS cases=${cases} failures=${failures} duplicate=${duplicate} dropped=${dropped} plan_controls=4`);
