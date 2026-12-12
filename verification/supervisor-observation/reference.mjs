// Standalone host-only admission and read-only replay reference; not a production runtime adapter.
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
function admit(auth, expected, observed, current, report, previous, next) {
  const fields=["process","boot","receipt","key"];
  if (!auth || !fields.every(k=>typeof expected[k]==="bigint" && expected[k]>0n && observed[k]===expected[k])) return 0;
  const parsed=parseSequence(next);
  if (parsed===null) return 0;
  if (parsed===previous && current===report && ["running","converged","failed"].includes(current)) return 2;
  if (parsed>previous && ((current==="accepted" && ["running","converged","failed"].includes(report)) ||
      (current==="running" && ["converged","failed"].includes(report)))) return 1;
  return 0;
}
function verify() {
  const max=(1n<<64n)-1n;
  const states=["pending","accepted","running","converged","failed"];
  const seq=[0n,1n,2n,(1n<<53n)-1n,1n<<53n,(1n<<53n)+1n,(1n<<63n)-1n,1n<<63n,max];
  const fields=["process","boot","receipt","key"];
  const expected={process:1n,boot:2n,receipt:3n,key:4n};
  const variants=[expected,...fields.map(key=>({...expected,[key]:5n}))];
  const counts=[0,0,0];
  for(let a=0;a<states.length;a++)for(let b=0;b<states.length;b++)for(const auth of [false,true])
    for(let v=0;v<variants.length;v++)for(let i=0;i<seq.length;i++)for(let j=0;j<seq.length;j++){
      const want=!auth||v!==0||j===0?0:i===j&&a===b&&a>=2?2:
        j>i&&((a===1&&b>=2)||(a===2&&b>=3))?1:0;
      const got=admit(auth,expected,variants[v],states[a],states[b],seq[i],seq[j].toString());
      if(got!==want)throw Error("admission/replay mismatch");counts[got]++;
    }
  const bad=[null,1,1n,undefined,"","0","01","-1","+1","1e3","1\n"," 1","1 ","١","18446744073709551616","999999999999999999999"];
  for(const input of bad)if(parseSequence(input)!==null)throw Error("invalid wire input accepted");
  if(parseSequence(max.toString())!==max||parseSequence("9007199254740993")!==9007199254740993n)throw Error("precision lost");
  for(const key of fields){
    const nil={...expected,[key]:0n};
    if(admit(true,nil,nil,"accepted","converged",0n,"1")!==0 ||
       admit(true,nil,nil,"running","running",1n,"1")!==0)throw Error("nil identity admitted");
  }
  if(counts.join(",")!=="20046,180,24")throw Error("unexpected matrix totals");
  return {cases:counts.reduce((a,b)=>a+b,0),advances:counts[1],replays:counts[2],rejected:counts[0],invalidWireControls:bad.length,nilIdentityControls:8};
}
console.log(JSON.stringify(verify()));
