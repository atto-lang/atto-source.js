// Host reference only; BigInt is used for u64-domain emulation, not a zero-allocation implementation.
function verify() {
  const MASK=(1n<<64n)-1n,MAX=(1n<<63n)-1n,MIN=-(1n<<63n),SIGN=1n<<63n;
  const OK=0,INEXACT=1,RANGE=2,INVALID=3;
  const err=s=>[s,0n];
  function gcd(a,b){while(b!==0n){const t=a%b;a=b;b=t}return a}
  function convert(x,n,d,mutant=""){
    if(n===0n||d===0n)return err(INVALID);
    let m=x<0n?-x:x;
    let g=gcd(n,d);n/=g;d/=g;
    g=gcd(m,d);m/=g;d/=g;
    if(d!==1n&&mutant!=="truncate")return err(INEXACT);
    const limit=x<0n&&mutant!=="reject-min"?SIGN:MAX;
    if(m>limit/n&&mutant!=="wrap")return err(RANGE);
    let p=m*n;
    if(mutant==="truncate")p/=d;
    if(mutant==="wrap")p&=MASK;
    return [OK,BigInt.asIntN(64,x<0n?-p:p)];
  }
  function oracle(x,n,d){
    if(n===0n||d===0n)return err(INVALID);
    const p=x*n;if(p%d!==0n)return err(INEXACT);
    const y=p/d;return y<MIN||y>MAX?err(RANGE):[OK,y];
  }
  let digest=0xcbf29ce484222325n,rng=0x8ce7c8c9af01b753n,checked=0;
  const counts=[0,0,0,0],mutants={};
  const mix=v=>{digest=((digest^(v&MASK))*0x100000001b3n)&MASK};
  function next(){rng=(rng^(rng<<13n))&MASK;rng^=rng>>7n;rng=(rng^(rng<<17n))&MASK;return rng}
  function check(x,n,d){
    const a=convert(x,n,d),e=oracle(x,n,d);
    if(a[0]!==e[0]||a[1]!==e[1])throw Error(`MISMATCH ${x} ${n} ${d}: ${a} != ${e}`);
    checked++;counts[a[0]]++;
    for(const v of [x,n,d,BigInt(a[0]),a[1]])mix(v);
    for(const k of ["truncate","reject-min","wrap"])if(!mutants[k]){
      const m=convert(x,n,d,k);
      if(m[0]!==e[0]||m[1]!==e[1])mutants[k]={x:String(x),n:String(n),d:String(d),expected:e.map(String),observed:m.map(String)};
    }
  }
  for(let x=-128n;x<=127n;x++)for(let n=1n;n<=24n;n++)for(let d=1n;d<=24n;d++)check(x,n,d);
  const values=[MIN,MIN+1n,-2n,-1n,0n,1n,2n,MAX-1n,MAX],ratios=[0n,1n,2n,3n,SIGN,MASK-1n,MASK];
  for(const x of values)for(const n of ratios)for(const d of ratios)check(x,n,d);
  for(let i=0;i<100000;i++){const x=BigInt.asIntN(64,next()),n=next(),d=next();check(x,n,d);check(x,n,n);check(x,n,1n);check(x,1n,d)}
  const fingerprint=digest.toString(16).padStart(16,"0");
  if(checked!==547897||counts.join(",")!=="141631,306091,100058,117"||fingerprint!=="433a8c9067357e93"||Object.keys(mutants).length!==3)throw Error("census/fingerprint/control mismatch");
  return {scope:"HOST_REFERENCE_ONLY",checked,counts,fingerprint,mutants};
}
console.log(JSON.stringify(verify()));
