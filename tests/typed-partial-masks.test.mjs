import {test} from "node:test";
import {compileProgramV2 as compile} from '../src/program-v2.mjs';
import assert from 'node:assert/strict';
const prefix='fnc select_value(bool flag,int n,bool other,int delta,bool last):int{return flag?(other?0:(last?n+delta:1)):1;} pub fnc main():int{';
const v=['true','39','false','3','true'];
test("all nontrivial mixed partial masks execute and reject mismatched captures",async()=>{
let good=0,bad=0;
for(let mask=1;mask<31;mask++){
 const holes=mask.toString(2).padStart(5,'0').split('').map(Number);
 const open=v.filter((_,i)=>holes[i]);
 for(let broken of [false,true]){
   const slots=v.map((x,i)=>holes[i]?'$':x);
   if(broken){const i=holes.indexOf(0);slots[i]=i%2?'true':'1';}
   const src=prefix+'const part=select_value::partial '+slots.join(',')+';return '+(broken?'part::arity!':'part('+open.join(',')+')')+';}';
   if(broken){assert.throws(()=>compile(src),/wrong scalar type/);bad++;continue;}
   const mod=await import('data:text/javascript,'+encodeURIComponent(compile(src)));
   assert.equal(mod.main(),42n);good++;
 }
}
assert.deepEqual({good,bad},{good:30,bad:30});
});
