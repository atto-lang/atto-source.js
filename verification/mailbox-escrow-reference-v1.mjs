// HOST_ONLY: abstract phase-fenced mailbox ledger; no actual transport, authenticated issuance or guest execution.
function suite(){
 const perms=xs=>xs.length===0?[[]]:xs.flatMap((x,i)=>perms(xs.filter((_,j)=>i!==j)).map(p=>[x,...p]));
 let cases=0,actions=0,wins=0,rejections=0;
 for(const owner of [0,1])for(const start of [1n,2n,(1n<<64n)-2n])for(const order of perms(["receive","cancel","stopSender","stopReceiver","replay"])){
  const max=(1n<<64n)-1n;let gen=start,phase="owned",a=owner,open=[true,true],charge=[0n,0n],mail=[0,0];charge[a]=32n;
  const receipt=()=>Object.freeze({gen,a,kind:phase});
  const match=(r,k)=>r.gen===gen&&r.a===a&&r.kind===k&&phase===k;
  const verify=()=>{if(charge[0]+charge[1]!==32n||charge[a]!==32n||mail[0]+mail[1]!==Number(phase==="escrow")||phase==="escrow"&&(!open[a]||!open[1-a])||phase==="owned"&&!open[a])throw Error("invariant");};
  const old=receipt();gen++;phase="escrow";mail[1-a]=1;const ticket=receipt();
  const settle=(r,recv)=>{if(!match(r,"escrow"))return false;mail[1-a]=0;if(recv){charge[a]=0n;a=1-a;charge[a]=32n;}phase=open[a]?"owned":"retiring";return true;};
  const stop=x=>{open[x]=false;if(phase==="escrow"){mail[1-a]=0;phase=open[a]?"owned":"retiring";}else if(phase==="owned"&&x===a)phase="retiring";};
  let won=0;
  for(const op of order){if(op==="receive"||op==="cancel"){if(settle(ticket,op==="receive"))won++;else rejections++;}else if(op==="replay"){if(settle(old,false))throw Error("old receipt accepted");rejections++;}else stop(op==="stopSender"?owner:1-owner);verify();actions++;}
  if(won>1||phase!=="retiring"||gen>max||match(ticket,"retiring")||match(old,"retiring"))throw Error("authority");
  const end=receipt();if(!match(end,"retiring"))throw Error("retirement");charge[a]=0n;phase="empty";if(match(end,"retiring")||charge[0]+charge[1]!==0n)throw Error("release");
  wins+=won;cases++;
 }
 return {cases,actions,wins,rejections};
}
console.log(JSON.stringify(suite()));
