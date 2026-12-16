// Restricted compiler metadata profile; no executable schema admission.
export function schemaHeaderFromTokens(tokens) {
  if(!Array.isArray(tokens)||!tokens.length||tokens.length>257)throw Error("E_SCHEMA_HEADER: token budget");
  let i=0;
  const at=v=>tokens[i]?.value===v;
  const fail=m=>{throw Error("E_SCHEMA_HEADER: "+m)};
  const take=v=>{if(!at(v)||tokens[i]?.kind!=="id")fail("expected "+v);i++};
  const reserved=new Set(["define","pub","schema","extends","implements","conforms","as","end","contract","class","struct","actor","interface","trait"]);
  const name=()=>{const t=tokens[i++];if(t?.kind!=="id"||typeof t.value!=="string"||!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(t.value)||reserved.has(t.value))fail("expected simple name");return t.value};
  take("define");const exported=at("pub");if(exported)take("pub");take("schema");
  const header={name:name(),pub:exported,extends:null,implements:[],conforms:[]};
  const seen=new Set();
  while(!at("as")){
    const k=tokens[i]?.value;
    if(!["extends","implements","conforms"].includes(k)||seen.has(k))fail("unknown or duplicate clause");
    take(k);seen.add(k);
    if(k==="extends")header.extends=name();
    else {
      const names=new Set();
      for(;;){
        const n=name();if(names.has(n))fail("duplicate name");names.add(n);
        if(!at(","))break;if(tokens[i].kind!=="sym")fail("invalid comma");i++;
      }
      header[k]=[...names];
    }
  }
  take("as");
  if(i!==tokens.length-1||tokens[i]?.kind!=="eof")fail("trailing or missing EOF");
  return header;
}

export function formatSchemaHeader(h){
  return ["define",...(h.pub?["pub"]:[]),"schema",h.name,...(h.extends?["extends",h.extends]:[]),...(h.implements.length?["implements",h.implements.join(", ")]:[]),...(h.conforms.length?["conforms",h.conforms.join(", ")]:[]),"as"].join(" ");
}

export function resolveSchemaHeaders(declarations,obligations){
  const fail=m=>{throw Error("E_SCHEMA_RESOLUTION: "+m)};
  const name=n=>{if(typeof n!=="string"||!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(n))fail("invalid name");return n};
  const names=ns=>{if(!Array.isArray(ns)||ns.length>128)fail("obligation budget");const out=ns.map(name);if(new Set(out).size!==out.length)fail("duplicate obligation");return out};
  if(!Array.isArray(declarations)||declarations.length>128||!Array.isArray(obligations)||obligations.length>256)fail("catalog budget");
  const schemas=new Map(), kinds=new Map();
  for(const o of obligations){
    if(!o||!["interface","trait","contract"].includes(o.kind)||kinds.has(name(o.name)))fail("invalid obligation declaration");
    kinds.set(o.name,o.kind);
  }
  for(const d of declarations){
    if(!d||typeof d.sealed!=="boolean"||!d.header||typeof d.header.pub!=="boolean")fail("invalid schema");
    const h=d.header,n=name(h.name);
    if(schemas.has(n)||kinds.has(n))fail("duplicate declaration");
    schemas.set(n,{sealed:d.sealed,base:h.extends===null?null:name(h.extends),interfaces:names(h.implements),contracts:names(h.conforms)});
  }
  for(const s of schemas.values()){
    if(s.base!==null&&(!schemas.has(s.base)||schemas.get(s.base).sealed))fail("invalid base");
    for(const n of s.interfaces)if(!["interface","trait"].includes(kinds.get(n)))fail("invalid interface");
    for(const n of s.contracts)if(kinds.get(n)!=="contract")fail("invalid contract");
  }
  // Repeated parent walks are deliberately independent of the Java memoized resolver.
  const out=[];
  for(const n of [...schemas.keys()].sort()){
    const ancestors=[],seen=new Set([n]),ifs=new Set(),cs=new Set();
    for(let at=n;at!==null;){
      const s=schemas.get(at);
      for(const x of s.interfaces)ifs.add(x);
      for(const x of s.contracts)cs.add(x);
      at=s.base;
      if(at!==null){if(seen.has(at))fail("inheritance cycle");seen.add(at);ancestors.push(at)}
    }
    out.push({name:n,ancestors,interfaces:[...ifs].sort(),contracts:[...cs].sort()});
  }
  return out;
}
