import { test } from "node:test";
import { schemaBodyFromTokens, canonicalBodyIR } from "../src/schema-body-v1.mjs";

function bodyTests(parse,encode){
  let checks=0;const ok=x=>{if(!x)throw Error("check "+checks);checks++};
  const fail=f=>{let bad=false;try{f()}catch{bad=true}ok(bad)};
  const ts=s=>[...s.replaceAll(";"," ; ").trim().split(/\s+/).map(value=>({kind:value===";"?"sym":"id",value})),{kind:"eof",value:"<eof>"}];
  const map={object_id:"u",object_name:"user",fields:[{id:"b",name:"name"},{id:"a",name:"age"}]};
  const one="define schema user as optional nullable string name; i64 age; end";
  const two="define schema user as i64 age; optional nullable string name; end";
  const a=parse(ts(one),map);
  const expected={schema:"atto.schema-ir.scalar.v1",profile:"data",objects:[{id:"u",name:"user",kind:"record",fields:[{id:"a",name:"age",type:"i64",required:true,nullable:false},{id:"b",name:"name",type:"string",required:false,nullable:true}]}]};
  ok(JSON.stringify(a)===JSON.stringify(expected));
  ok(encode(a)===encode(parse(ts(two),{...map,fields:[...map.fields].reverse()})));
  ok(encode(a)==='{"objects":[{"fields":[{"id":"a","name":"age","nullable":false,"required":true,"type":"i64"},{"id":"b","name":"name","nullable":true,"required":false,"type":"string"}],"id":"u","kind":"record","name":"user"}],"profile":"data","schema":"atto.schema-ir.scalar.v1"}');
  for(const source of ["define pub schema user as i64 age; optional nullable string name; end","define schema user extends base as i64 age; optional nullable string name; end","define schema user conforms c as i64 age; optional nullable string name; end","define schema user implements i as i64 age; optional nullable string name; end","define schema user as i64 age; i64 age; end","define schema user as i64 age optional nullable string name; end","define schema user as i64 age; nullable optional string name; end","define schema user as i64 age; optional optional string name; end","define schema user as i64 age; f64 name; end","define schema user as i64 age; string name; end end","define schema user as i64 age; string name;","define schema user as i64 age; string name; define schema other as end"])fail(()=>parse(ts(source),map));
  for(const id of [{...map,object_name:"other"},{...map,object_id:"!"},{...map,fields:[map.fields[0]]},{...map,fields:[...map.fields,{id:"z",name:"extra"}]},{...map,fields:[map.fields[0],{id:"b",name:"age"}]},{...map,fields:[map.fields[0],map.fields[0]]},{...map,extra:true}])fail(()=>parse(ts(one),id));
  for(const type of ["bool","i64","string","bytes"])for(const required of [false,true])for(const nullable of [false,true]){
    const text="define schema user as "+(required?"":"optional ")+(nullable?"nullable ":"")+type+" x; end";
    const r=parse(ts(text),{object_id:"u",object_name:"user",fields:[{id:"x1",name:"x"}]}).objects[0].fields[0];
    ok(r.type===type&&r.required===required&&r.nullable===nullable&&r.id==="x1");
  }
  ok(parse(ts("define schema user as end"),{object_id:"u",object_name:"user",fields:[]}).objects[0].fields.length===0);
  return {checks,source:one,identity:map,canonical:encode(a)};
}

test("restricted schema body token and IR vectors",()=>console.log(bodyTests(schemaBodyFromTokens,canonicalBodyIR)));
