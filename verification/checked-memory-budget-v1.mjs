// HOST_ONLY reference. No compiler output, real heap or production ledger claim.
function suite(){
 const max=(1n<<64n)-1n;
 function valid(x){return typeof x==="bigint"&&x>=0n&&x<=max;}
 function reserve(used,cap,n){if(!valid(used)||!valid(cap)||!valid(n)||used>cap||n>cap-used)return null;return used+n;}
 function move(from,to,cap,n){if(!valid(from)||!valid(n)||n>from)return null;const next=reserve(to,cap,n);return next===null?null:[from-n,next];}
 let cases=0;
 const check=(a,c,n)=>{const r=reserve(a,c,n),expected=a+n<=c?a+n:null;if(r!==expected)throw Error("reserve");cases++;};
 for(let a=0n;a<64n;a++)for(let c=0n;c<64n;c++)for(let n=0n;n<64n;n++)check(a,c,n);
 const v=[0n,1n,2n,4294967294n,4294967295n,4294967296n,(1n<<63n)-1n,max-1n,max];
 for(const a of v)for(const b of v)for(const c of v){check(a,b,c);for(const n of v){const r=move(a,b,c,n),ok=n<=a&&b+n<=c;if(ok!==(r!==null)||r&&(r[0]!==a-n||r[1]!==b+n||r[0]+r[1]!==a+b))throw Error("move");cases++;}}
 const invalid=[-1n,max+1n,1,NaN,Infinity,"1",null];let controls=0;
 for(const x of invalid){if(reserve(x,max,1n)!==null||reserve(0n,x,1n)!==null||reserve(0n,max,x)!==null||move(x,0n,max,1n)!==null)throw Error("invalid input");controls+=4;}
 let used=0n;for(let i=0;i<1000000;i++){used=reserve(used,64n,64n);if(used!==64n)throw Error("churn");used-=64n;}
 if(cases!==269434||used!==0n)throw Error("census");return {cases,controls,cycles:1000000};
}
console.log(JSON.stringify(suite()));
