// Pure metadata contract checks. No guest or proof-witness admission.
export function verifyFieldContracts(resolved, writer, catalog) {
  const fail=()=>{throw new TypeError("E_SCHEMA_CONTRACT: invalid metadata")};
  const exact=(o,ks)=>{if(!o||typeof o!=="object"||Array.isArray(o)||Object.keys(o).length!==ks.length||!ks.every(k=>Object.hasOwn(o,k)))fail()};
  const name=n=>{if(typeof n!=="string"||!/^[a-z][a-z0-9_]{0,63}$/.test(n))fail();return n};
  const list=(a,n)=>{if(!Array.isArray(a)||a.length>n)fail();return a};
  const min=-(2n**63n),max=2n**63n-1n;
  const bound=s=>{if(typeof s!=="string"||s.length>20||!/^(0|-?[1-9][0-9]*)$/.test(s))fail();const n=BigInt(s);if(n<min||n>max)fail();return n};
  const fields=fs=>{
    const out=new Map();
    for(const f of list(fs,256)){
      exact(f,["name","type","required","nullable","range"]);
      const n=name(f.name);
      if(out.has(n)||!["bool","i64","string","bytes"].includes(f.type)||typeof f.required!=="boolean"||typeof f.nullable!=="boolean")fail();
      let range=null;
      if(f.range!==null){exact(f.range,["min","max"]);if(f.type!=="i64")fail();range=[bound(f.range.min),bound(f.range.max)];if(range[0]>range[1])fail()}
      out.set(n,{type:f.type,required:f.required,nullable:f.nullable,range});
    }
    return out;
  };
  // Resolved metadata is not an authenticated compiler witness.
  exact(resolved,["name","ancestors","interfaces","contracts"]);
  const required=list(resolved.contracts,128).map(name);
  if(new Set(required).size!==required.length)fail();
  const actual=fields(writer),contracts=new Map();
  for(const c of list(catalog,128)){exact(c,["name","fields"]);const n=name(c.name);if(contracts.has(n))fail();contracts.set(n,fields(c.fields))}
  const results=[];
  for(const n of required.slice().sort()){
    if(!contracts.has(n)){results.push({name:n,status:"unknown",issues:[{field:null,reason:"missing_contract"}]});continue}
    const issues=[];
    for(const key of [...contracts.get(n).keys()].sort()){
      const r=contracts.get(n).get(key),f=actual.get(key);
      const issue=reason=>issues.push({field:key,reason});
      if(!f){if(r.required)issue("missing_field");continue}
      if(r.required&&!f.required)issue("field_may_be_absent");
      if(!r.nullable&&f.nullable)issue("field_may_be_null");
      if(r.type!==f.type)issue("type_mismatch");
      else if(r.range){
        const [a,b]=f.range??[min,max];
        if(a<r.range[0]||b>r.range[1])issue("range_not_contained");
      }
    }
    results.push({name:n,status:issues.length?"disproven":"proven",issues});
  }
  return {admitted:results.every(r=>r.status==="proven"),results};
}
