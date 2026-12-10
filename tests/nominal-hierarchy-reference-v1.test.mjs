import {nominalHierarchy} from '../src/nominal-hierarchy-reference-v1.mjs';
const modes=["EXACT","UPPER_BOUND_OPEN","UPPER_BOUND_CLOSED"];
const check=(b,m)=>{if(!b)throw Error(m)};
let graphs=0,validComplete=0,cyclic=0,unrooted=0,cases=0,counts={YES:0,NO:0,UNKNOWN:0},mutants={open_as_closed:0,unknown_as_no:0,skip_descendants:0};
for(let mask=0;mask<512;mask++){
 const types=Array.from({length:4},(_,i)=>({id:i,parents:[]}));
 let bit=0;for(let i=1;i<4;i++)for(let j=0;j<4;j++)if(i!==j){if(mask&(1<<bit))types[i].parents.push(j);bit++;}
 const r=types.map(t=>Array.from({length:4},(_,j)=>t.parents.includes(j)));
 for(let k=0;k<4;k++)for(let i=0;i<4;i++)for(let j=0;j<4;j++)r[i][j] ||= r[i][k]&&r[k][j];
 const cycle=r.some((row,i)=>row[i]);for(let i=0;i<4;i++)r[i][i]=true;
 const rooted=r.every(row=>row[0]);graphs++;if(cycle)cyclic++;else if(rooted)validComplete++;else unrooted++;
 for(const complete of [false,true]){
  let h=null;try{h=nominalHierarchy(types,complete)}catch(e){if(!e.message.startsWith("E_NOMINAL:"))throw e;}
  check(!!h===(!cycle&&(!complete||rooted)),"graph admission");
  if(!h)continue;
  for(let p=0;p<4;p++)for(let t=0;t<4;t++)for(const mode of modes){
   // Independent possible-dynamic-type oracle. Open world admits a fresh
   // subtype of both p and t when p does not already imply t.
   const possible=mode==="EXACT"?[p]:[0,1,2,3].filter(i=>r[i][p]);
   const matches=possible.map(i=>r[i][t]);if(mode==="UPPER_BOUND_OPEN"&&!r[p][t])matches.push(true);
   const want=!complete?"UNKNOWN":matches.every(Boolean)?"YES":matches.some(Boolean)?"UNKNOWN":"NO";
   check(h.match(p,mode,t)===want,"oracle disagreement");cases++;counts[want]++;
   if(mode==="UPPER_BOUND_OPEN"&&complete&&h.match(p,"UPPER_BOUND_CLOSED",t)!==want)mutants.open_as_closed++;
   if(want==="UNKNOWN")mutants.unknown_as_no++;
   if(complete&&mode==="UPPER_BOUND_CLOSED"&&h.match(p,"EXACT",t)!==want)mutants.skip_descendants++;
  }
 }
}
for(const v of Object.values(mutants))check(v>0,"vacuous mutation");
const invalid=[[{id:0,parents:[0]}],[{id:0,parents:[]},{id:1,parents:[0,0]}],[{id:0,parents:[]},{id:2,parents:[0]}],[{id:0,parents:[]},{id:1,parents:[2]}]];
for(const types of invalid){let rejected=false;try{nominalHierarchy(types,true)}catch(e){rejected=e.message.startsWith("E_NOMINAL:")}check(rejected,"malformed type");}
console.log(JSON.stringify({graphs,validComplete,cyclic,unrooted,cases,counts,mutants,negative:invalid.length}));
