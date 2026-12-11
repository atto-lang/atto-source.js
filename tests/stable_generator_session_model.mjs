// Abstract session lifecycle exploration; does not prove implementation refinement.
function model(){
 const N=2,MAXG=2,MAXI=2;
 const init={inc:1,g:0,closed:false,slots:Array.from({length:N},()=>[0,0,0,0])};
 const key=JSON.stringify,copy=s=>JSON.parse(key(s));
 const ops=[["stop"],["restart"],...Array.from({length:N},(_,i)=>[["alloc",i],["trim",i]]).flat()];
 for(let i=0;i<N;i++)for(let inc=1;inc<=MAXI;inc++)for(let g=0;g<=MAXG;g++)for(const k of ["write","read","settle"])ops.push([k,i,inc,g]);
 function valid(s,op){const [k,i,inc,g]=op,e=s.slots[i];if(k==="stop")return !s.closed;if(k==="restart")return s.closed&&s.inc<MAXI&&s.slots.every(x=>x[0]===0);if(k==="alloc")return !s.closed&&s.g<MAXG&&e[0]!==1;if(k==="trim")return e[0]===2;return e[0]===1&&inc===s.inc&&g===e[1];}
 function step(s,op,m=""){const [k,i,inc,g]=op;const e=s.slots[i];let allowed=valid(s,op);
 if(m==="post-stop"&&k==="alloc")allowed=s.g<MAXG&&e[0]!==1;
 if(m==="restart-live"&&k==="restart")allowed=s.closed&&s.inc<MAXI;
 if(m==="stale-inc"&&["write","read","settle"].includes(k))allowed=e[0]===1&&g===e[1];
 if(m==="stale-gen"&&["write","read","settle"].includes(k))allowed=e[0]===1&&inc===s.inc;
 if(m==="trim-live"&&k==="trim")allowed=e[0]!==0;
 if(!allowed)return null;
 const t=copy(s),x=t.slots[i];
 if(k==="stop")t.closed=true;
 else if(k==="restart"){t.inc++;t.g=0;t.closed=false;t.slots=init.slots.map(x=>x.slice());}
 else if(k==="alloc"){x[0]=1;x[1]=++t.g;x[2]=0;x[3]=1;}
 else if(k==="write")x[2]=1;
 else if(k==="settle"){x[0]=2;x[1]=0;if(m!=="no-scrub")x[2]=0;if(m==="early-refund")x[3]=0;}
 else if(k==="trim"){t.slots[i]=[0,0,0,0];}
 return t;
 }
 function audit(s){const gens=new Set();if(s.inc<1||s.inc>MAXI||s.g<0||s.g>MAXG)return "namespace";for(const [p,g,d,c] of s.slots){if(c!==Number(p!==0))return "backing charge";if(p!==1&&(g||d))return "scrub and retire";if(p===1){if(g<1||g>s.g||gens.has(g))return "generation";gens.add(g);}}return null;}
 const q=[init],seen=new Set([key(init)]),mutants=["post-stop","restart-live","stale-inc","stale-gen","trim-live","no-scrub","early-refund"],defects={};let transitions=0,denied=0,stale=0,postStop=0,restarts=0,settleAfterStop=0,trim=0;
 for(let j=0;j<q.length;j++){const s=q[j];if(audit(s))throw Error("initial");for(const op of ops){transitions++;const t=step(s,op),ok=valid(s,op);if(Boolean(t)!==ok)throw Error("authorization");if(!t){denied++;if(["read","write","settle"].includes(op[0])&&s.slots[op[1]][0]===1)stale++;if(op[0]==="alloc"&&s.closed)postStop++;}
 else{const bad=audit(t);if(bad)throw Error(bad);if(op[0]==="stop"&&key(t.slots)!==key(s.slots))throw Error("stop retains");if(op[0]==="restart")restarts++;if(op[0]==="settle"&&s.closed)settleAfterStop++;if(op[0]==="trim")trim++;const h=key(t);if(!seen.has(h)){seen.add(h);q.push(t);}}
 for(const m of mutants)if(!defects[m]){const t=step(s,op,m);const bad=Boolean(t)!==ok?"operation guard":t&&audit(t);if(bad)defects[m]=bad;}
 }}
 if(mutants.some(m=>!defects[m])||!restarts||!settleAfterStop||!trim||!stale||!postStop)throw Error("coverage");
 return {scope:"bounded serial session abstraction",bounds:{slots:N,generations:MAXG,incarnations:MAXI},states:q.length,transitions,denied,stale,postStop,restarts,settleAfterStop,trim,defects};
}
console.log(JSON.stringify(model()));
