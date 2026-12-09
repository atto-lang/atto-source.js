import {typedTransfer,verifyTypedTransfer} from '../src/ssa-typed-transfer-reference-v1.mjs';
function runTypedTransfer(){
 const places=["i0","i1","i2","i3","f0","f1","f2","f3","m0","m8","m16","m24","it","ft"],kinds=["bool","i64","f64"];
 let configurations=0,accepted=0,rejected=0,mutants=0,stackPairs=0,operations=0;
 for(const k of kinds)for(const s of places)for(const d of places)for(const ai of [false,true])for(const af of [false,true]){
  const payloads=k==="bool"?[0n,1n]:[0n,0xffffffffffffffffn,0x7ff8000000000001n,0x8000000000000000n,0x0123456789abcdefn];
  for(const p of payloads){configurations++;const ops=typedTransfer(k,s,d,ai,af);if(ops===null){rejected++;continue;}
   if(!verifyTypedTransfer(k,s,d,ops,ai,af,p))throw Error("valid schedule mismatch");
   accepted++;operations+=ops.length;if(ops.length===2)stackPairs++;
   if(ops.length){const m=ops.map(x=>({...x}));m[0].bytes=k==="bool"?8:1;if(verifyTypedTransfer(k,s,d,m,ai,af,p))throw Error("wrong width");mutants++;if(verifyTypedTransfer(k,s,d,ops.slice(1),ai,af,p))throw Error("missing op");mutants++;}
  }
 }
 return {configurations,accepted,rejected,stackPairs,operations,mutants};
}
const result=runTypedTransfer();
if(JSON.stringify(result)!=="{\"configurations\":9408,\"accepted\":2784,\"rejected\":6624,\"stackPairs\":288,\"operations\":2688,\"mutants\":4800}")throw Error('census changed');
console.log(JSON.stringify(result));

for(const [s,d,ai,af] of [["m32","i0",true,true],["m00","i0",true,true],[null,"i0",true,true],["m0","i0",1,true],["m0","i0",true,null]]) {
 if(typedTransfer("i64",s,d,ai,af)!==null||verifyTypedTransfer("i64",s,d,[],ai,af,0n))throw Error("malformed transfer admitted");
}
if(verifyTypedTransfer("i64","i0","i1",[null],true,true,0n))throw Error("malformed instruction admitted");

let malformedPayloads=0;
for(const k of ["bool","i64","f64"]){
 const bank=k==="f64"?["f0","f1","f2","f3"]:["i0","i1","i2","i3"];
 const places=[...bank,"m0","m8","m16","m24"];
 const bad=[null,undefined,42,"1",{},-1n,1n<<64n,...(k==="bool"?[2n,255n]:[])];
 for(const s of places)for(const d of places)for(const payload of bad){
  const ops=typedTransfer(k,s,d,true,true);
  if(ops===null||verifyTypedTransfer(k,s,d,ops,true,true,payload)!==false)throw Error("invalid payload admitted");
  malformedPayloads++;
 }
}
if(malformedPayloads!==1472)throw Error("malformed payload census changed");
console.log("TYPED_PAYLOAD_REJECTION_PASS cases=1472");
