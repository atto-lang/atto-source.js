// Reference adapter for checked Rust census shape from #1771. Not a live producer or parser.
// Checked-IR ordinals, lexical site keys and dynamic occurrences are distinct namespaces.
// Only a separately checked correspondence can ever link them.
export function admitCensus(expected, envelope) {
 const fail=m=>{throw Error("E_CENSUS: "+m)};
 const obj=(x,keys)=>x!==null&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
 const hex=(x,n)=>typeof x==="string"&&x.length===n&&!/[^0-9a-f]/.test(x);
 const nat=(x,m)=>Number.isSafeInteger(x)&&x>=0&&x<=m;
 const pinKeys=["producer","compiler","source","guest","graph","generation","unit","profile","function_index"];
 const pin=x=>obj(x,pinKeys)&&x.producer==="RUST_CHECKED_CENSUS_V1"&&hex(x.compiler,40)&&["source","guest","graph"].every(k=>hex(x[k],64))&&typeof x.generation==="string"&&/^(0|[1-9][0-9]{0,18})$/.test(x.generation)&&BigInt(x.generation).toString()===x.generation&&BigInt(x.generation)<=9223372036854775807n&&typeof x.unit==="string"&&x.unit.length<=512&&x.unit.split("/").every(p=>p.length>0&&!/[^A-Za-z0-9_.-]/.test(p)&&p!=="."&&p!=="..")&&["STRICT","COMPATIBILITY"].includes(x.profile)&&nat(x.function_index,4294967295);
 if(!pin(expected)||!obj(envelope,["pin","nodes","catches","events","opaque_regions"])||!pin(envelope.pin)||pinKeys.some(k=>expected[k]!==envelope.pin[k]))fail("snapshot mismatch");
 const {nodes,catches,events,opaque_regions}=envelope;
 if(!Array.isArray(nodes)||!nodes.length||nodes.length>256||!Array.isArray(catches)||!Array.isArray(events)||catches.length+events.length>4096||!nat(opaque_regions,4096))fail("budget");
 const deg=Array(nodes.length).fill(0);let edges=0;
 for(const n of nodes){
  if(!obj(n,["kind","targets"])||!["STEP","THROW","RAISE","RETURN","PROPAGATE","GAP"].includes(n.kind)||!Array.isArray(n.targets)||!n.targets.every((t,i)=>nat(t,nodes.length-1)&&(i===0||n.targets[i-1]<t)))fail("node");
  if(["RETURN","PROPAGATE","GAP"].includes(n.kind)&&n.targets.length!==0)fail("terminal targets");
  if(["STEP","THROW","RAISE"].includes(n.kind)&&!n.targets.length)fail("empty nonterminal");
  edges+=n.targets.length;if(edges>1024)fail("edge budget");for(const t of n.targets)deg[t]++;
 }
 const seen=new Set([0]),q=[0];for(let i=0;i<q.length;i++)for(const t of nodes[q[i]].targets)if(!seen.has(t)){seen.add(t);q.push(t);}
 if(seen.size!==nodes.length)fail("unreachable node");
 const ready=deg.flatMap((n,i)=>n===0?[i]:[]);for(let i=0;i<ready.length;i++)for(const t of nodes[ready[i]].targets)if(--deg[t]===0)ready.push(t);
 if(ready.length!==nodes.length)fail("cycle");
 const ids=new Set(),catchIds=new Set(),out=[];
 let prev=-1;
 for(const c of catches){
  if(!obj(c,["ordinal","saved_slot","snapshot_slot","outer_catch"])||!nat(c.ordinal,4095)||c.ordinal<=prev||!nat(c.saved_slot,4294967295)||!nat(c.snapshot_slot,4294967295)||c.saved_slot===c.snapshot_slot||(c.outer_catch!==null&&!catchIds.has(c.outer_catch)))fail("catch");
  prev=c.ordinal;ids.add(c.ordinal);catchIds.add(c.ordinal);
 }
 prev=-1;
 for(const e of events){
  if(!obj(e,["ordinal","kind","catch_candidate","operand","handle_slot"])||!nat(e.ordinal,4095)||e.ordinal<=prev||ids.has(e.ordinal)||!["THROW","RAISE"].includes(e.kind)||!["FRESH_BUILTIN_ERROR","CAUGHT_BUILTIN_ERROR","LOCAL_BUILTIN_ERROR"].includes(e.operand))fail("event");
  if(e.catch_candidate!==null&&(!catchIds.has(e.catch_candidate)||e.catch_candidate>=e.ordinal||e.kind!=="THROW"))fail("route");
  if(e.operand==="FRESH_BUILTIN_ERROR"?e.handle_slot!==null:(!nat(e.handle_slot,4294967295)||e.kind==="RAISE"))fail("operand");
  if(e.operand==="CAUGHT_BUILTIN_ERROR"&&!catches.some(c=>c.ordinal<e.ordinal&&c.snapshot_slot===e.handle_slot))fail("unknown catch slot");
  ids.add(e.ordinal);prev=e.ordinal;
  out.push(Object.freeze({ordinal:e.ordinal,kind:e.kind,catch_candidate:e.catch_candidate,operand:e.operand,handle_slot:e.handle_slot,nominal_match:"UNKNOWN",activation:"UNKNOWN",site_key:null,occurrence_id:null}));
 }
 return Object.freeze({namespace:"CHECKED_IR_ORDINAL",pin:Object.freeze({...expected}),events:Object.freeze(out),complete:false,proof_available:false,unknown_remainder:true,opaque_regions});
}

// Exact compact JSON emitted by the proposed Rust producer. Re-encoding in
// schema order rejects duplicate keys, alternate number spellings, escapes,
// trailing bytes and reordered fields before returning any candidate.
// This is deliberately NOT a signature or compiler-to-source correspondence.
export function admitCensusWire(expected, wire) {
 const fail=m=>{throw Error("E_CENSUS: "+m)};
 if(typeof wire!=="string"||wire.length>1048576||/[^\x20-\x7e]/.test(wire))fail("wire encoding or budget");
 let v;try{v=JSON.parse(wire)}catch{fail("invalid JSON")}
 const result=admitCensus(expected,v);
 const ordered=(x,keys)=>Object.fromEntries(keys.map(k=>[k,x[k]]));
 const canonical=JSON.stringify({
  pin:ordered(v.pin,["producer","compiler","source","guest","graph","generation","unit","profile","function_index"]),
  nodes:v.nodes.map(n=>ordered(n,["kind","targets"])),
  catches:v.catches.map(c=>ordered(c,["ordinal","saved_slot","snapshot_slot","outer_catch"])),
  events:v.events.map(e=>ordered(e,["ordinal","kind","catch_candidate","operand","handle_slot"])),
  opaque_regions:v.opaque_regions
 });
 if(canonical!==wire)fail("noncanonical wire");
 return result;
}
