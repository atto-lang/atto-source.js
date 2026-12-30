import {compileCheckedI32GuardedV1 as compile} from "../src/checked-i32-guarded-v1.mjs";
import assert from "node:assert/strict";
import test from "node:test";
const CAP=33554431n,MAX=2147483647n,MIN=-2147483648n;
const cases=[
  ["counter sum","pub fnc main(i32 x): i32 { do if x >= 0 && x <= 33554431 then return x * 64; else return 0; fi }",x=>x>=0n&&x<=CAP?x*64n:0n],
  ["saturating lane increment","pub fnc main(i32 x): i32 { do if x >= 0 && x < 33554431 then return x + 1; else return x; fi }",x=>x>=0n&&x<CAP?x+1n:x],
  ["debit","pub fnc main(i32 x): i32 { do if x > 0 then return x - 1; else return x; fi }",x=>x>0n?x-1n:x],
  ["credit","pub fnc main(i32 x): i32 { do if x >= 0 && x < 2147483647 then return x + 1; else return x; fi }",x=>x>=0n&&x<MAX?x+1n:x],
  ["conservation","pub fnc main(i32 x): i32 { do if x > 0 then return (x - 1) + 1; else return x; fi }",x=>x]
];
const vectors=[MIN,MIN+1n,-1n,0n,1n,2n,CAP-1n,CAP,CAP+1n,MAX-1n,MAX];
const mutants=[
  ["pub fnc main(i32 x): i32 { return x * 64; }",CAP+1n],
  ["pub fnc main(i32 x): i32 { return x + 1; }",MAX],
  ["pub fnc main(i32 x): i32 { return x - 1; }",MIN]
];
async function verify(load){
  let values=0,traps=0,denials=0;
  for(const [label,source,expected] of cases)for(const staticAdmission of [false,true]){
    const guest=await load(source,staticAdmission);
    for(const input of vectors){assert.equal(guest(input),expected(input),label);values++}
  }
  for(const [source,witness] of mutants){
    const guest=await load(source,false);
    assert.throws(()=>guest(witness),/E_I32_OVERFLOW/);traps++;
    assert.throws(()=>compile(source,{staticAdmission:true}),/E_CHECKED_I32_UNPROVEN/);denials++;
  }
  assert.deepEqual([values,traps,denials],[110,3,3]);
  return {values,traps,denials};
}
test("actual checked-i32 POC arithmetic projections",async()=>{
  const load=async(source,staticAdmission)=>(await import("data:text/javascript,"+encodeURIComponent(compile(source,{staticAdmission})))).main;
  console.log("PASS POC guarded i32",JSON.stringify(await verify(load)));
});
