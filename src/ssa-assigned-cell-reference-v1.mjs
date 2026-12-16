// Candidate disjoint-cell reference; not connected to compiler emission.
export function assignedCellSchedule(copies, scratchAllowed, cellCount=6) {
 if(!Array.isArray(copies)||!Number.isInteger(cellCount)||cellCount<1||cellCount>128||typeof scratchAllowed!=="boolean"||copies.length>cellCount)throw Error("E_LIMIT");
 const pending=new Map(),seen=new Set(),valid=x=>Number.isInteger(x)&&x>=0&&x<cellCount;
 for(const p of copies){if(!Array.isArray(p)||p.length!==2||!valid(p[0])||!valid(p[1])||seen.has(p[0]))throw Error("E_COPY");const [d,s]=p;seen.add(d);if(d!==s)pending.set(d,s);}
 const out=[];
 while(pending.size){
  const sources=new Set(pending.values()),ready=[...pending.keys()].sort((a,b)=>a-b).find(d=>!sources.has(d));
  if(ready!==undefined){out.push(["move",ready,pending.get(ready)]);pending.delete(ready);continue;}
  if(!scratchAllowed)return null;
  const pivot=Math.min(...pending.keys());out.push(["save",pivot]);let d=pivot;
  for(;;){if(!pending.has(d))throw Error("E_CYCLE");const s=pending.get(d);pending.delete(d);if(s===pivot){out.push(["restore",d]);break;}out.push(["move",d,s]);d=s;}
 }
 return out;
}
export function verifyAssignedCellSchedule(copies, steps, scratchAllowed, cellCount=6) {
 if(!Number.isInteger(cellCount)||cellCount<1||cellCount>128||typeof scratchAllowed!=="boolean"||!Array.isArray(copies)||!Array.isArray(steps)||copies.length>cellCount)return false;
 const valid=x=>Number.isInteger(x)&&x>=0&&x<cellCount, expected=new Map(),writes=new Set(),seen=new Set();
 for(const p of copies){if(!Array.isArray(p)||p.length!==2||!valid(p[0])||!valid(p[1])||expected.has(p[0]))return false;const [d,s]=p;expected.set(d,s);if(d!==s)writes.add(d);}
 if(steps.length>2*writes.size)return false;
 const initial=Array.from({length:cellCount},(_,i)=>i),state=[...initial];let scratch=null;
 for(const p of steps){if(!Array.isArray(p)||!valid(p[1]))return false;const [op,d,s]=p;if(op==="save"){if(p.length!==2||!scratchAllowed||scratch!==null)return false;scratch=state[d];continue;}
 if(!writes.has(d)||seen.has(d))return false;
 if(op==="move"){if(p.length!==3||!valid(s))return false;state[d]=state[s];}
 else if(op==="restore"){if(p.length!==2||scratch===null)return false;state[d]=scratch;scratch=null;}
 else return false;seen.add(d);
 }
 return scratch===null&&seen.size===writes.size&&initial.every((v,d)=>state[d]===(expected.has(d)?initial[expected.get(d)]:v));
}
