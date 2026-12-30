import { schemaHeaderFromTokens } from "./schema-header-resolution-v1.mjs";

// Proposed restricted metadata-only schema body. No guest admission.
export function schemaBodyFromTokens(tokens,identity){
  const fail=m=>{throw Error("E_SCHEMA_BODY: "+m)};
  if(!Array.isArray(tokens)||tokens.length<6||tokens.length>2048)fail("token budget");
  const hEnd=tokens.findIndex(t=>t?.kind==="id"&&t.value==="as");
  if(hEnd<0)fail("missing header");
  const h=schemaHeaderFromTokens([...tokens.slice(0,hEnd+1),{kind:"eof",value:"<eof>"}]);
  if(h.pub||h.extends!==null||h.implements.length||h.conforms.length)fail("visibility or obligations require full compiler IR");
  const id=n=>{if(typeof n!=="string"||!/^[a-z][a-z0-9_]{0,63}$/.test(n))fail("invalid identifier");return n};
  const reserved=new Set(["define","pub","schema","as","end","extends","implements","conforms","contract","class","struct","actor","interface","trait","optional","nullable","i64","bool","string","bytes"]);
  const fieldName=n=>{id(n);if(reserved.has(n))fail("reserved name");return n};
  fieldName(h.name);
  const exact=(o,ks)=>{if(!o||typeof o!=="object"||Array.isArray(o)||Object.keys(o).length!==ks.length||!ks.every(k=>Object.hasOwn(o,k)))fail("invalid identity map")};
  exact(identity,["object_id","object_name","fields"]);id(identity.object_id);
  if(identity.object_name!==h.name||!Array.isArray(identity.fields)||identity.fields.length>256)fail("identity map mismatch");
  const ids=new Map(),used=new Set();
  for(const x of identity.fields){exact(x,["id","name"]);fieldName(x.name);id(x.id);if(ids.has(x.name)||used.has(x.id))fail("duplicate identity");ids.set(x.name,x.id);used.add(x.id)}
  let i=hEnd+1;
  const at=v=>tokens[i]?.kind==="id"&&tokens[i].value===v;
  const takeWord=()=>{const t=tokens[i++];if(t?.kind!=="id"||typeof t.value!=="string")fail("expected word");return t.value};
  const fields=[],seen=new Set();
  while(!at("end")){
    if(fields.length>=256)fail("field budget");
    const optional=at("optional");if(optional)i++;
    const nullable=at("nullable");if(nullable)i++;
    const type=takeWord();
    if(!["bool","i64","string","bytes"].includes(type))fail("unsupported field type or modifier order");
    const name=fieldName(takeWord());
    if(seen.has(name)||!ids.has(name))fail("duplicate field or missing identity");
    seen.add(name);
    if(tokens[i]?.kind!=="sym"||tokens[i].value!==";")fail("expected semicolon");i++;
    fields.push({id:ids.get(name),name,type,required:!optional,nullable});
  }
  i++;if(i!==tokens.length-1||tokens[i]?.kind!=="eof")fail("trailing or missing EOF");
  if(seen.size!==ids.size)fail("unused identity");
  fields.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  return {schema:"atto.schema-ir.scalar.v1",profile:"data",objects:[{id:identity.object_id,name:h.name,kind:"record",fields}]};
}

export function canonicalBodyIR(ir){
  const sort=v=>Array.isArray(v)?v.map(sort):v!==null&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().map(k=>[k,sort(v[k])])):v;
  return JSON.stringify(sort(ir));
}
