import {validateJoinProvenanceV2 as validate} from '../src/join-provenance-v2.mjs';
function verify(validate){
 const pin={instance:"a".repeat(32),epoch:"1",source:"b".repeat(64),facts:"c".repeat(64),graph:"d".repeat(64),revision:"0"};
 const occurrences=[0,1,2,3].map(i=>({domain:"d"+i,key:"1",channel:"THROW"}));
 const registrations=occurrences.flatMap(child=>occurrences.filter(receiver=>child!==receiver).map(receiver=>({domain:receiver.domain,key:child.domain,child,receiver})));
 const parent={pin,occurrences,registrations};
 const row=(i,j,nominal="YES")=>({child:occurrences[i],receiver:occurrences[j],registration_domain:"d"+j,registration_key:"d"+i,nominal,outcome:"YES",registration:"YES",mapping:"YES"});
 const options=occurrences.map((_,j)=>[[-1,"YES"],...[0,1,2,3].filter(i=>i!==j).flatMap(i=>[[i,"YES"],[i,"UNKNOWN"]])]);
 const check=(x,m)=>{if(!x)throw Error(m)};
 let cases=0,accepted=0,rejected=0,unknownRows=0,ignoreUnknown=0;
 const acyclic=(rows,skipUnknown=false)=>{
  const reach=Array.from({length:4},()=>Array(4).fill(false));
  rows.forEach(x=>{if(!skipUnknown||x.nominal!=="UNKNOWN")reach[Number(x.child.domain[1])][Number(x.receiver.domain[1])]=true});
  for(let k=0;k<4;k++)for(let i=0;i<4;i++)for(let j=0;j<4;j++)reach[i][j] ||= reach[i][k]&&reach[k][j];
  return reach.every((r,i)=>!r[i]);
 };
 for(const a of options[0])for(const b of options[1])for(const c of options[2])for(const d of options[3]){
  const rows=[a,b,c,d].flatMap(([i,e],j)=>i<0?[]:[row(i,j,e)]);
  const want=acyclic(rows);let result=null;try{result=validate(parent,{pin,rows})}catch(e){if(!String(e.message).startsWith("E_JOIN_PROVENANCE:"))throw e;}
  check(!!result===want,"independent closure disagreed");
  if(result){accepted++;check(!result.complete&&!result.proof_available&&result.unknown_remainder,"promoted candidate");check(result.rows.length===rows.length,"lost row");check(result.rows.every((x,i)=>x.status===(rows[i].nominal==="UNKNOWN"?"UNKNOWN":"LINK_CANDIDATE")),"evidence mismatch");unknownRows+=result.rows.filter(x=>x.status==="UNKNOWN").length;}
  else{rejected++;if(acyclic(rows,true))ignoreUnknown++;}
  cases++;
 }
 const good=row(0,1);const wrongChild={...good,child:occurrences[2]};const wrongReceiver={...good,receiver:occurrences[2],registration_domain:"d2"};
 // Existing registration d2/d0 is a valid different registration, not a denial.
 // Explicitly bind d2/d0 to another receiver occurrence to test substitution.
 const extra={domain:"d1",key:"2",channel:"THROW"};
 const expanded={...parent,occurrences:[...occurrences,extra]};
 const deny=[
  [parent,{pin:{...pin,instance:"e".repeat(32)},rows:[good]}],
  [parent,{pin:{...pin,epoch:"2"},rows:[good]}],
  [parent,{pin:{...pin,revision:"1"},rows:[good]}],
  [parent,{pin,rows:[wrongChild]}],
  [expanded,{pin,rows:[{...good,receiver:extra}]}],
  [parent,{pin,rows:[good,good]}],
  [parent,{pin,rows:[{...good,mapping:"NO"}]}],
  [parent,{pin,rows:[{...good,registration_domain:"d0"}]}],
  [parent,{pin,rows:[{...good,child:{...good.child,channel:"PANIC"}}]}],
  [parent,{pin,rows:[{...good,extra:true}]}],
  [{...parent,registrations:[...registrations,registrations[0]]},{pin,rows:[]}],
  [parent,{pin,rows:Array(4097).fill(good)}]
 ];
 for(const [p,b] of deny){let rejected=false;try{validate(p,b)}catch(e){rejected=String(e.message).startsWith("E_JOIN_PROVENANCE:")}check(rejected,"negative control accepted");}
 const frozen=validate(parent,{pin,rows:[good]});check(Object.isFrozen(frozen)&&Object.isFrozen(frozen.rows)&&Object.isFrozen(frozen.rows[0]),"mutable result");
 check(validate(parent,{pin,rows:[wrongReceiver]}).rows.length===1,"valid alternate registration rejected");
 check(cases===2401&&accepted===729&&rejected===1672&&unknownRows===972&&ignoreUnknown===1319,"census");
 return {cases,accepted,rejected,unknownRows,ignoreUnknown,negative:deny.length,immutable:true};
}
console.log(JSON.stringify(verify(validate)));
