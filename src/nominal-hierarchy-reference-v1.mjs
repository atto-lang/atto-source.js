// Finite nominal reference, companion to Java NominalHandlerMatchV1.
// Ordinals are local to the pinned hierarchy. This does not infer compiler identity.
export function nominalHierarchy(types, complete) {
 const fail=m=>{throw Error("E_NOMINAL: "+m)};
 const n=Array.isArray(types)?types.length:0;
 if(n<1||n>128||typeof complete!=="boolean")fail("inventory");
 const parents=[],children=Array.from({length:n},()=>[]),degree=[],anc=Array.from({length:n},(_,i)=>new Set([i]));
 let edges=0;
 for(let i=0;i<n;i++){
  const t=types[i];if(!t||typeof t!=="object"||Object.keys(t).length!==2||t.id!==i||!Array.isArray(t.parents)||(i===0&&t.parents.length)||t.parents.length>n||(edges+=t.parents.length)>4096)fail("type");
  const distinct=new Set();for(const p of t.parents){if(!Number.isSafeInteger(p)||p<0||p>=n||p===i||distinct.has(p))fail("parent");distinct.add(p);children[p].push(i);}
  parents.push([...distinct]);degree.push(distinct.size);
 }
 const q=degree.flatMap((d,i)=>d===0?[i]:[]);
 for(let i=0;i<q.length;i++)for(const c of children[q[i]]){for(const a of anc[q[i]])anc[c].add(a);if(--degree[c]===0)q.push(c);}
 if(q.length!==n)fail("cyclic ancestry");
 if(complete&&anc.some(a=>!a.has(0)))fail("unproven root");
 return Object.freeze({match(payload,mode,handler){
  if(!["EXACT","UPPER_BOUND_OPEN","UPPER_BOUND_CLOSED"].includes(mode))fail("mode");
  if(!complete||![payload,handler].every(i=>Number.isSafeInteger(i)&&i>=0&&i<n))return "UNKNOWN";
  if(anc[payload].has(handler))return "YES";
  if(mode==="EXACT")return "NO";
  if(mode==="UPPER_BOUND_OPEN")return "UNKNOWN";
  return anc.some(a=>a.has(payload)&&a.has(handler))?"UNKNOWN":"NO";
 }});
}
