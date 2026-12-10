// Source-independent checked task-join provenance reference; not compiler admission.
// The caller owns trusted compiler inventories and publication transactions.
// Dynamic occurrence identity only; static recursive CFGs are not constrained.
export function validateJoinProvenanceV2(parent, batch) {
  const fail=reason=>{throw Error("E_JOIN_PROVENANCE: "+reason)};
  const obj=(x,fields)=>x!==null&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).length===fields.length&&fields.every(k=>Object.hasOwn(x,k));
  const id=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,64}$/.test(x);
  const hex=(x,n)=>typeof x==="string"&&x.length===n&&/^[a-f0-9]+$/.test(x);
  const u63=x=>typeof x==="string"&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
  const channels=["THROW","RAISE","PANIC","ERR","NONE","CANCEL","HOST_FATAL"];
  const pinFields=["instance","epoch","source","facts","graph","revision"];
  const pin=x=>obj(x,pinFields)&&hex(x.instance,32)&&u63(x.epoch)&&x.epoch!=="0"&&hex(x.source,64)&&hex(x.facts,64)&&hex(x.graph,64)&&u63(x.revision);
  const list=x=>Array.isArray(x)&&x.length<=4096;
  if(!obj(parent,["pin","occurrences","registrations"])||!pin(parent.pin)||!list(parent.occurrences)||!list(parent.registrations)||!obj(batch,["pin","rows"])||!pin(batch.pin)||!list(batch.rows))fail("shape");
  if(pinFields.some(k=>parent.pin[k]!==batch.pin[k]))fail("stale pin");
  const key=(d,k)=>d+":"+k;
  const occurrence=x=>obj(x,["domain","key","channel"])&&id(x.domain)&&id(x.key)&&channels.includes(x.channel);
  const qualified=x=>key(x.domain,x.key);
  const occ=new Map(),regs=new Map();
  for(const x of parent.occurrences){
    if(!occurrence(x)||occ.has(qualified(x)))fail("occurrence");
    occ.set(qualified(x),x.channel);
  }
  const resolved=x=>occurrence(x)&&occ.get(qualified(x))===x.channel;
  const endpoints=x=>resolved(x.child)&&resolved(x.receiver)&&x.child.domain!==x.receiver.domain;
  for(const x of parent.registrations){
    if(!obj(x,["domain","key","child","receiver"])||!id(x.domain)||!id(x.key)||!endpoints(x)||x.domain!==x.receiver.domain||regs.has(qualified(x)))fail("registration");
    regs.set(qualified(x),[qualified(x.child),qualified(x.receiver)]);
  }
  const indeg=new Map(),edges=new Map(),receivers=new Set(),out=[];
  for(const x of batch.rows){
    if(!obj(x,["child","receiver","registration_domain","registration_key","nominal","outcome","registration","mapping"])||!endpoints(x)||!id(x.registration_domain)||!id(x.registration_key)||x.registration_domain!==x.receiver.domain)fail("row");
    const a=qualified(x.child),b=qualified(x.receiver),reg=regs.get(key(x.registration_domain,x.registration_key));
    if(!reg||reg[0]!==a||reg[1]!==b||receivers.has(b))fail("endpoint or duplicate");
    const ev=[x.nominal,x.outcome,x.registration,x.mapping];
    if(ev.some(v=>v!=="YES"&&v!=="UNKNOWN"))fail("negative or malformed evidence");
    receivers.add(b);if(!edges.has(a))edges.set(a,[]);edges.get(a).push(b);
    if(!indeg.has(a))indeg.set(a,0);indeg.set(b,(indeg.get(b)||0)+1);
    out.push(Object.freeze({child:a,receiver:b,status:ev.includes("UNKNOWN")?"UNKNOWN":"LINK_CANDIDATE"}));
  }
  const queue=[...indeg].filter(([,n])=>n===0).map(([k])=>k);
  for(let i=0;i<queue.length;i++)for(const b of edges.get(queue[i])||[]){const n=indeg.get(b)-1;indeg.set(b,n);if(n===0)queue.push(b);}
  if(queue.length!==indeg.size)fail("causal cycle");
  out.sort((a,b)=>a.receiver<b.receiver?-1:a.receiver>b.receiver?1:0);
  return Object.freeze({rows:Object.freeze(out),complete:false,proof_available:false,unknown_remainder:true});
}
