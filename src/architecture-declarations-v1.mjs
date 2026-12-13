// Conservative metadata-only name profile shared with Java and Rust.
const RESERVED_PREVIEW_NAMES = new Set(["abstract","actor","arr","as","async","await","block","break","catch","cb","class","conforms","const","continue","contract","cpu","def","default","defer","define","do","done","elif","else","elseif","end","eq","export","extends","false","fi","finally","fnc","for","from","generator","gpu","guard","if","ifnot","impl","implements","import","interface","is","isoactor","let","loop","match","matches","module","mut","namespace","nb","neq","new","nlex","null","obj","of","over","panic","private","pub","quantum","raise","readch","recover","return","routine","rt","select","self","shared","spawn","static","stop","struct","super","susp","suspends","switch","then","throw","trait","trap","true","try","type","typeof","types","unless","unsafe","untrusted","val","void","while","writech","yield"]);
export function architectureDeclarationsFromTokens(tokens) {
 const fail=m=>{throw Error("E_ARCH_METADATA: "+m)};
 if(!Array.isArray(tokens)||tokens.length<2||tokens.length>8192)fail("token budget");
 let i=0;
 const at=(value,kind="id")=>tokens[i]?.value===value&&tokens[i]?.kind===kind;
 const take=(value,kind="id")=>{if(!at(value,kind))fail("expected "+value);i++};
 const name=()=>{const t=tokens[i++];if(t?.kind!=="id"||typeof t.value!=="string"||!/^[A-Za-z_][A-Za-z0-9_]{0,63}$(?![\s\S])/.test(t.value)||RESERVED_PREVIEW_NAMES.has(t.value))fail("expected simple name");return t.value};
 const sym=v=>take(v,"sym");
 const decls=[],names=new Map();
 while(tokens[i]?.kind!=="eof"){
  if(decls.length>=128)fail("declaration budget");
  take("define");const exported=at("pub");if(exported)take("pub");
  let kind=name();if(kind==="arch")kind="architecture";
  if(!["architecture","topic","deployment"].includes(kind))fail("unsupported declaration");
  const id=name();if(names.has(id))fail("duplicate declaration "+id);names.set(id,kind);take("as");
  let d={kind,name:id,pub:exported};
  if(kind==="topic"){take("payload");sym(":");d.payload=name();sym(";");}
  else if(kind==="deployment"){take("architecture");sym(":");d.architecture=name();sym(";");}
  else{
   const components=[],edges=[],claims=[],ids=new Set(),edgeKeys=new Set();
   while(!at("end")){
    if(components.length+edges.length+claims.length>=1024)fail("architecture item budget");
    if(at("component")){take("component");const n=name();sym(":");const type=name();sym(";");if(ids.has(n))fail("duplicate component "+n);ids.add(n);components.push({name:n,type});}
    else if(at("dependency")){take("dependency");const from=name();sym("->");const to=name();sym(":");const edge_kind=name();sym(";");if(!["build","communication","startup"].includes(edge_kind))fail("unsupported edge kind");const key=JSON.stringify([from,to,edge_kind]);if(edgeKeys.has(key))fail("duplicate dependency");edgeKeys.add(key);edges.push({from,to,kind:edge_kind});}
    else if(at("require")||at("forbid")){const verb=name(),from=name();take("reaches");const to=name();let claim={kind:verb==="require"?"require_path":"forbid_path",from,to};if(at("only_through")){if(verb!=="require")fail("unsupported claim");take("only_through");claim={kind:"only_through",from,to,via:name()};}sym(";");claims.push(claim);}
    else fail("unsupported architecture item");
   }
   for(const e of edges)if(!ids.has(e.from)||!ids.has(e.to))fail("unresolved dependency endpoint");
   for(const c of claims)if(!ids.has(c.from)||!ids.has(c.to)||c.from===c.to||(c.kind==="only_through"&&(!ids.has(c.via)||c.via===c.from||c.via===c.to)))fail("invalid claim endpoints");
   const cmp=(a,b)=>a<b?-1:a>b?1:0;
   d={...d,components:components.sort((a,b)=>cmp(a.name,b.name)),edges:edges.sort((a,b)=>cmp(a.from,b.from)||cmp(a.to,b.to)||cmp(a.kind,b.kind)),claims:claims.sort((a,b)=>cmp(JSON.stringify(a),JSON.stringify(b)))};
  }
  take("end");decls.push(d);
 }
 if(i!==tokens.length-1||decls.length===0)fail("trailing or missing EOF");
 for(const d of decls)if(d.kind==="deployment"&&names.get(d.architecture)!=="architecture")fail("unresolved architecture");
 return {version:1,complete:false,declarations:decls.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)};
}
