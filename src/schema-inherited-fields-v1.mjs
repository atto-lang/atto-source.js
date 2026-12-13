import {resolveSchemaHeaders} from "./schema-header-resolution-v1.mjs";
import {verifyFieldContracts} from "./schema-field-contract-v1.mjs";

// Metadata-only inherited field preservation; not mutable subtyping or guest admission.
export function resolveSchemaFields(declarations, obligations, catalog){
  const fail=m=>{throw new TypeError("E_SCHEMA_FIELDS: "+m)};
  const exact=(o,ks)=>{if(!o||typeof o!=="object"||Array.isArray(o)||Object.keys(o).length!==ks.length||!ks.every(k=>Object.hasOwn(o,k)))fail("invalid shape")};
  const list=(a,n)=>{if(!Array.isArray(a)||a.length>n)fail("budget");return a};
  const id=n=>{if(typeof n!=="string"||!/^[a-z][a-z0-9_]{0,63}$/.test(n))fail("invalid identity");return n};
  const empty={name:"validation",ancestors:[],interfaces:[],contracts:[]};
  // Validate even unused catalog entries with the existing checker.
  verifyFieldContracts(empty,[],catalog);
  const own=new Map();
  const plain=f=>({name:f.name,type:f.type,required:f.required,nullable:f.nullable,range:f.range});
  for(const d of list(declarations,128)){
    exact(d,["header","sealed","fields"]);
    const fields=new Map(),names=new Set();
    for(const f of list(d.fields,256)){
      exact(f,["id","name","type","required","nullable","range"]);
      const key=id(f.id),n=id(f.name);
      if(fields.has(key)||names.has(n))fail("duplicate field");
      fields.set(key,{id:key,...plain(f),range:f.range===null?null:{...f.range}});
      names.add(n);
    }
    verifyFieldContracts(empty,[...fields.values()].map(plain),[]);
    if(!d.header||own.has(d.header.name))fail("duplicate declaration");
    own.set(d.header.name,fields);
  }
  const resolved=resolveSchemaHeaders(declarations.map(({header,sealed})=>({header,sealed})),obligations);
  const lookup=new Map(resolved.map(r=>[r.name,r])),done=new Map();
  // Parent-first, regardless of input or lexical order.
  for(const r of resolved.slice().sort((a,b)=>a.ancestors.length-b.ancestors.length)){
    const parent=r.ancestors[0],previous=parent?done.get(parent):null;
    const fields=new Map(previous?.fields.map(f=>[f.id,f])??[]);
    const names=new Map([...fields.values()].map(f=>[f.name,f.id]));
    for(const [key,f] of own.get(r.name)){
      const old=fields.get(key);
      if(names.has(f.name)&&names.get(f.name)!==key)fail("inherited name collision");
      if(old){
        if(old.name!==f.name||old.type!==f.type)fail("inherited identity changed");
        const report=verifyFieldContracts({...empty,contracts:["inherited_field"]},[plain(f)],[{name:"inherited_field",fields:[plain(old)]}]);
        if(!report.admitted)fail("inherited constraint weakened");
      }
      fields.set(key,f);names.set(f.name,key);
    }
    if(fields.size>256)fail("effective field budget");
    const ordered=[...fields.values()].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
    const report=verifyFieldContracts(lookup.get(r.name),ordered.map(plain),catalog);
    // A field proof is not an interface witness or closed-record substitutability.
    done.set(r.name,{name:r.name,fields:ordered,contracts:report.results,unverified_interfaces:r.interfaces,admitted:report.admitted&&r.interfaces.length===0&&(!previous||previous.admitted)});
  }
  return [...done.values()].sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
}
