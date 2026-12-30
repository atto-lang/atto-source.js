// Independent bounded full-state accounting differential; host reference only.
// Execute: node verification/cbc-full-state-differential.mjs
// Both engines share the operation harness; ancestor accounting differs.
function verifyFullState() {
  const parent=[0,0,0,1,2,4], paths=[[0],[3,1,0],[5,4,2,0]], nodes=[0,3,5], caps=[[3,3],[2,2],[3,3],[2,2],[2,3],[3,3]], demand=[[2,1],[1,2]];
  const initial=()=>({slots:[{node:null,gen:0},{node:null,gen:0}],live:[null,null],old:[null,null]});
  const snapshot=s=>JSON.stringify(s);
  const charges=(slots,reference,mutant)=>{
    const used=caps.map(()=>[0,0]);
    if(reference) {
      for(let n=0;n<6;n++)for(let o=0;o<2;o++){
        const k=nodes.indexOf(slots[o].node);
        if(k>=0&&paths[k].includes(n))for(let p=0;p<2;p++)used[n][p]+=demand[o][p];
      }
    } else for(let o=0;o<2;o++){
      let n=slots[o].node;
      if(n===null)continue;
      for(;;){for(let p=0;p<2;p++)used[n][p]+=demand[o][p];if(n===0||mutant==="omit_ancestors")break;n=parent[n];}
    }
    return used;
  };
  function apply(s,a,reference,mutant=""){
    const o=a%2,op=Math.floor(a/2),slot=s.slots[o],before=snapshot(s);
    let h=null, target=null, eligible=false, retire=false, stale=false;
    if(op<3){eligible=s.live[o]===null;target=nodes[op];}
    else if(op<6){h=s.live[o];target=nodes[op-3];eligible=h!==null&&slot.node!==target;}
    else if(op===6){h=s.live[o];eligible=h!==null;retire=true;}
    else {h=s.old[o];eligible=h!==null;stale=true;retire=op===7;target=op===8?5:null;}
    if(h!==null)eligible=eligible&&slot.node!==null&&(mutant==="ignore_generation"||slot.gen===h.gen);
    if(stale&&h===null)eligible=false;
    if(op>=3&&op<7&&h===null)eligible=false;
    if(op<3&&slot.node!==null)eligible=false;
    let accepted=false;
    if(eligible){
      const gen=slot.gen+(mutant==="reuse_generation"?0:1);
      const next=s.slots.map(v=>({...v}));next[o]={node:retire?null:target,gen};
      const used=charges(next,reference,mutant);
      if(Number.isSafeInteger(gen)&&(retire||gen<Number.MAX_SAFE_INTEGER||mutant==="consume_terminal")&&used.every((v,n)=>v.every((x,p)=>x>=0&&x<=caps[n][p]))){
        s.slots=next;accepted=true;
        if(op>=3)s.old[o]=h;
        s.live[o]=retire?null:{owner:o,gen};
      }
    }
    if(!accepted&&mutant==="mutate_on_denial")s.slots[o].gen++;
    if(!accepted&&snapshot(s)!==before)throw Error("denial changed complete state");
    if(stale&&accepted)throw Error("stale handle accepted");
    return accepted;
  }
  function run(mutant=""){
    let accepted=0,denied=0,staleAttempts=0,transitions=0;
    for(let history=0;history<18**4;history++){
      const a=initial(),b=initial();let code=history;
      for(let i=0;i<4;i++){
        const op=code%18;code=Math.floor(code/18);
        if(Math.floor(op/2)>=7&&a.old[op%2]!==null)staleAttempts++;
        const x=apply(a,op,false,mutant),y=apply(b,op,true);
        if(x!==y||snapshot(a)!==snapshot(b)||JSON.stringify(charges(a.slots,false,mutant))!==JSON.stringify(charges(b.slots,true)))throw Error("differential mismatch at "+history+":"+i);
        transitions++;if(x)accepted++;else denied++;
      }
    }
    return {histories:18**4,transitions,accepted,denied,staleAttempts};
  }
  function boundary(mutant="") {
    const max=Number.MAX_SAFE_INTEGER;
    const a=initial();
    const check=(v)=>{if(!v)throw Error("terminal generation invariant");};
    a.slots[0].gen=max-1;
    let before=snapshot(a);
    check(!apply(a,0,false,mutant)&&snapshot(a)===before);
    a.slots[0].gen=max-2;
    check(apply(a,0,false,mutant)&&a.slots[0].gen===max-1);
    before=snapshot(a);
    check(!apply(a,8,false,mutant)&&snapshot(a)===before);
    check(apply(a,12,false,mutant)&&a.slots[0].node===null&&a.slots[0].gen===max);
    check(charges(a.slots,false).flat().every(v=>v===0));
    before=snapshot(a);
    for(const op of [0,14,16])check(!apply(a,op,false,mutant)&&snapshot(a)===before);
    check(apply(a,5,false,mutant)&&apply(a,13,false,mutant));
    check(a.slots[0].node===null&&a.slots[0].gen===max);
    check(charges(a.slots,false).flat().every(v=>v===0));
  }
  boundary();
  let terminalMutantDetected=false;
  try{boundary("consume_terminal")}catch(e){terminalMutantDetected=true;}
  if(!terminalMutantDetected)throw Error("terminal mutation survived");
  const baseline=run();
  if(baseline.accepted!==133524||baseline.denied!==286380)throw Error("canonical counts disagree");
  const mutants=["omit_ancestors","ignore_generation","reuse_generation","mutate_on_denial"];
  const detected=[];
  for(const mutant of mutants){let failure=null;try{run(mutant)}catch(e){failure=e.message}if(!failure)throw Error("surviving mutant "+mutant);detected.push({mutant,failure});}
  return {baseline,detected,terminalMutantDetected};
}
console.log(JSON.stringify(verifyFullState()));
