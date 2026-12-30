import {test} from "node:test";
import {resolveSchemaFields} from "../src/schema-inherited-fields-v1.mjs";
function testInheritance(resolveSchemaFields){
  let checks=0;const ok=x=>{if(!x)throw Error("check "+checks);checks++};
  const reject=f=>{let bad=false;try{f()}catch{bad=true}ok(bad)};
  const fld=(required=true,nullable=false,min=-2,max=2)=>({id:"age_id",name:"age",type:"i64",required,nullable,range:{min:String(min),max:String(max)}});
  const decl=(name,base,fields,conforms=[],impl=[],sealed=false)=>({header:{name,pub:false,extends:base,implements:impl,conforms},sealed,fields});
  const plain=({id,...f})=>f;
  const run=(a,b,extra=[])=>resolveSchemaFields([decl("root",null,[a]),decl("child","root",[b,...extra])],[],[]);
  const root=fld(),narrow=fld(true,false,0,1);
  const extra={id:"other_id",name:"other",type:"bool",required:true,nullable:false,range:null};
  ok(run(root,narrow,[extra])[0].fields.length===2);
  ok(resolveSchemaFields([decl("root",null,[root]),decl("child","root",[])],[],[])[0].fields[0].range.min==="-2");
  reject(()=>run(root,{...narrow,id:"new_id"}));
  reject(()=>run(root,{...narrow,name:"renamed"}));
  reject(()=>run(root,{...narrow,type:"bool",range:null}));
  reject(()=>run(root,fld(false,false,0,1)));
  reject(()=>run(root,fld(true,true,0,1)));
  reject(()=>run(root,fld(true,false,-3,1)));
  reject(()=>run(root,narrow,[{...extra,id:"age_id"}]));
  reject(()=>resolveSchemaFields([decl("root",null,[root],[],[],true),decl("child","root",[])],[],[]));
  const obs=[{name:"c",kind:"contract"}];
  const ds=[decl("root",null,[root],["c"]),decl("child","root",[narrow])];
  const catalog=[{name:"c",fields:[plain(root)]}];
  const results=resolveSchemaFields(ds,obs,catalog);
  ok(results.every(r=>r.admitted));
  ok(JSON.stringify(results)===JSON.stringify(resolveSchemaFields([...ds].reverse(),obs,catalog)));
  ok(resolveSchemaFields(ds,obs,[]).every(r=>!r.admitted&&r.contracts[0].status==="unknown"));
  // A child may not launder an invalid base through a stronger field.
  const strict=[{name:"c",fields:[plain(narrow)]}];
  const failed=resolveSchemaFields(ds,obs,strict);
  ok(!failed[0].admitted&&failed[0].contracts[0].status==="proven"&&!failed[1].admitted);
  ok(!resolveSchemaFields([decl("root",null,[root],[],["i"])],[{name:"i",kind:"interface"}],[])[0].admitted);
  const profiles=[];
  for(let a=-2;a<=2;a++)for(let b=a;b<=2;b++)for(const r of [false,true])for(const n of [false,true])profiles.push(fld(r,n,a,b));
  const domain=[undefined,null,-3,-2,-1,0,1,2,3];
  const accepts=(f,v)=>v===undefined?!f.required:v===null?f.nullable:v>=Number(f.range.min)&&v<=Number(f.range.max);
  let pairs=0,admit=0,deny=0;
  for(const base of profiles)for(const child of profiles){
    const expected=domain.every(v=>!accepts(child,v)||accepts(base,v));
    let actual=false;try{actual=run(base,child).every(r=>r.admitted)}catch{}
    ok(actual===expected);pairs++;if(actual)admit++;else deny++;
  }
  ok(pairs===3600);
  return {checks,pairs,admit,deny};
}
test("inherited fields and constraints",()=>console.log(testInheritance(resolveSchemaFields)));
