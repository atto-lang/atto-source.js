import {test} from "node:test";
import {verifyFieldContracts} from "../src/schema-field-contract-v1.mjs";
import {resolveSchemaHeaders} from "../src/schema-header-resolution-v1.mjs";
function exercise(verifyFieldContracts,resolveSchemaHeaders){
  let checks=0;const ok=v=>{if(!v)throw Error("check "+checks);checks++};
  const reject=f=>{let bad=false;try{f()}catch{bad=true}ok(bad)};
  const fld=(required=true,nullable=false,a=null,b=null,type="i64")=>({name:"age",type,required,nullable,range:a===null?null:{min:String(a),max:String(b)}});
  const fields=f=>f===null?[]:[f];
  const decl=(name,base,conforms)=>({sealed:false,header:{name,pub:false,extends:base,implements:[],conforms}});
  const res=resolveSchemaHeaders([decl("base",null,["age_contract"]),decl("child","base",["other"])],[{name:"age_contract",kind:"contract"},{name:"other",kind:"contract"}]).find(x=>x.name==="child");
  const c=(f,name="age_contract")=>({name,fields:fields(f)});
  const single={name:"child",ancestors:[],interfaces:[],contracts:["age_contract"]};
  const narrow=fld(true,false,0,10),wide=fld(true,false,-1,20);
  ok(verifyFieldContracts(res,[narrow],[c(wide),c(null,"other")]).admitted);
  ok(!verifyFieldContracts(res,[narrow],[c(wide)]).admitted);
  ok(verifyFieldContracts(res,[narrow],[c(wide)]).results[1].status==="unknown");
  ok(!verifyFieldContracts(res,[narrow],[c(wide),c(fld(true,false,0,0),"other")]).admitted);
  ok(!verifyFieldContracts(single,[fld()],[c(wide)]).admitted);
  ok(!verifyFieldContracts(single,[fld(true,false,null,null,"string")],[c(wide)]).admitted);
  ok(verifyFieldContracts(single,[fld(true,false,"-9223372036854775808","9223372036854775807")],[c(fld())]).admitted);
  for(const x of ["-0","01","+1","9223372036854775808","-9223372036854775809"])reject(()=>verifyFieldContracts(single,[fld(true,false,x,1)],[c(wide)]));
  reject(()=>verifyFieldContracts(single,[fld(true,false,1,0)],[c(wide)]));
  reject(()=>verifyFieldContracts(single,[narrow,narrow],[c(wide)]));
  reject(()=>verifyFieldContracts(single,[narrow],[c(wide),c(wide)]));
  reject(()=>verifyFieldContracts({...single,contracts:["age_contract","age_contract"]},[narrow],[c(wide)]));
  reject(()=>verifyFieldContracts(single,[fld(true,false,0,1,"bool")],[c(wide)]));
  reject(()=>verifyFieldContracts(single,[{...narrow,required:1}],[c(wide)]));
  const profiles=[null];for(let a=-2;a<=2;a++)for(let b=a;b<=2;b++)for(const required of [false,true])for(const nullable of [false,true])profiles.push(fld(required,nullable,a,b));
  const domain=[undefined,null,-3,-2,-1,0,1,2,3];
  const accepts=(f,v,open)=>f===null?(open||v===undefined):v===undefined?!f.required:v===null?f.nullable:v>=Number(f.range.min)&&v<=Number(f.range.max);
  let pairs=0,comparisons=0;
  for(const w of profiles)for(const r of profiles){
    const expected=domain.every(v=>{comparisons++;return !accepts(w,v,false)||accepts(r,v,true)});
    ok(verifyFieldContracts(single,fields(w),[c(r)]).admitted===expected);pairs++;
  }
  ok(pairs===3721&&comparisons===16545);
  return {checks,pairs,comparisons};
}
test("inherited field obligation entailment",()=>console.log(exercise(verifyFieldContracts,resolveSchemaHeaders)));
