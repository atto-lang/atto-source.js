// Standalone host-only admission reference; not a production runtime adapter.
function parseSequence(text) {
  if (typeof text !== "string" || text.length === 0 || text.length > 20 || text[0] === "0") return null;
  let value = 0n;
  for (let i = 0; i < text.length; i++) {
    const digit = text.charCodeAt(i) - 48;
    if (digit < 0 || digit > 9) return null;
    value = value * 10n + BigInt(digit);
    if (value > 18446744073709551615n) return null;
  }
  return value;
}
function verify() {
  const max=(1n<<64n)-1n;
  const states=["pending","accepted","running","converged","failed"];
  const seq=[0n,1n,2n,(1n<<53n)-1n,1n<<53n,(1n<<53n)+1n,(1n<<63n)-1n,1n<<63n,max];
  const fields=["process","boot","receipt","key"];
  const expected={process:"1",boot:"2",receipt:"3",key:"4"};
  const variants=[expected,...fields.map(key=>({...expected,[key]:"foreign"}))];
  function admit(auth,actual,current,report,previous,next) {
    const parsed=parseSequence(next);
    return auth&&fields.every(key=>expected[key]===actual[key])&&parsed!==null&&parsed>previous&&
      ((current==="accepted"&&["running","converged","failed"].includes(report))||
       (current==="running"&&["converged","failed"].includes(report)));
  }
  let cases=0,allowed=0;
  for(const a of states)for(const b of states)for(const auth of [false,true])for(let v=0;v<variants.length;v++)
    for(let i=0;i<seq.length;i++)for(let j=0;j<seq.length;j++){
      const want=auth&&v===0&&j>i&&((a==="accepted"&&states.indexOf(b)>=2)||(a==="running"&&states.indexOf(b)>=3));
      const got=admit(auth,variants[v],a,b,seq[i],seq[j].toString());
      if(got!==want)throw Error("admission mismatch");cases++;if(got)allowed++;
    }
  const bad=[null,1,1n,undefined,"","0","01","-1","+1","1e3","1\n"," 1","1 ","١","18446744073709551616","999999999999999999999"];
  for(const input of bad)if(parseSequence(input)!==null)throw Error("invalid wire input accepted");
  if(parseSequence(max.toString())!==max||parseSequence("9007199254740993")!==9007199254740993n)throw Error("precision lost");
  return {cases,allowed,rejected:cases-allowed,invalidWireControls:bad.length};
}
console.log(JSON.stringify(verify()));
