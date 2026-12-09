// Standalone typed disjoint-cell transfer reference. Not production emission.
export function typedTransfer(k,s,d,allowInt,allowFloat){
 const mem=p=>typeof p==="string"&&["m0","m8","m16","m24"].includes(p),valid=p=>typeof p==="string"&&(mem(p)||(k==="f64"?/^f[0-3]$/.test(p):/^i[0-3]$/.test(p)));
 if(!["bool","i64","f64"].includes(k)||typeof allowInt!=="boolean"||typeof allowFloat!=="boolean"||!valid(s)||!valid(d))return null;
 if(s===d)return [];
 const bytes=k==="bool"?1:8,op=(source,destination)=>({op:mem(source)?"load":mem(destination)?"store":"move",bytes,source,destination});
 if(mem(s)&&mem(d)){const t=k==="f64"?"ft":"it";if(!(k==="f64"?allowFloat:allowInt))return null;return [op(s,t),op(t,d)];}
 return [op(s,d)];
}
export function verifyTypedTransfer(k,s,d,ops,allowInt,allowFloat,payload){
 if(!Array.isArray(ops)||!["bool","i64","f64"].includes(k)||typeof allowInt!=="boolean"||typeof allowFloat!=="boolean"||typeof s!=="string"||typeof d!=="string")return false;
 // Payloads are canonical unsigned bit patterns, including opaque f64 bits.
 if(typeof payload!=="bigint"||payload<0n||payload>(k==="bool"?1n:0xffffffffffffffffn))return false;
 const width=k==="bool"?1:8,mem=p=>typeof p==="string"&&["m0","m8","m16","m24"].includes(p),off=p=>Number(p.slice(1)),temp=k==="f64"?"ft":"it";
 const valid=p=>mem(p)&&[0,8,16,24].includes(off(p)) || (k==="f64"?/^f[0-3]$/.test(p):/^i[0-3]$/.test(p));
 if(!valid(s)||!valid(d))return false;
 if(mem(s)&&mem(d)&&s!==d&&!(k==="f64"?allowFloat:allowInt))return false;
 const initial=Array.from({length:40},(_,i)=>(17*i+91)&255),registers={};
 for(const p of ["i0","i1","i2","i3","f0","f1","f2","f3"])registers[p]=0xabcdef0123456789n;
 function put(p,v,bytes,m,r){if(mem(p)){for(let j=0;j<bytes;j++)m[off(p)+j]=Number((v>>BigInt(j*8))&255n);}else r[p]=v;}
 function get(p,bytes,m,r){if(!mem(p))return r[p];let v=0n;for(let j=0;j<bytes;j++)v|=BigInt(m[off(p)+j])<<BigInt(j*8);return v;}
 put(s,payload,width,initial,registers);
 const expected=[...initial],er={...registers};put(d,payload,width,expected,er);
 const actual=[...initial],ar={...registers};
 if(ops.length!==(s===d?0:mem(s)&&mem(d)?2:1))return false;
 for(const [j,x] of ops.entries()){
  if(!x||typeof x!=="object"||x.bytes!==width||x.source===x.destination)return false;
  const a=x.source,b=x.destination;
  if(typeof a!=="string"||typeof b!=="string")return false;
  if(a!==s&&a!==temp||b!==d&&b!==temp||a===temp&&j!==1||b===temp&&j!==0)return false;
  if((a===temp||b===temp)&&!(mem(s)&&mem(d)))return false;
  if(x.op!==(mem(a)?"load":mem(b)?"store":"move")||mem(a)&&mem(b))return false;
  const v=get(a,width,actual,ar);if(v===undefined)return false;put(b,v,width,actual,ar);
 }
 return expected.every((v,i)=>v===actual[i])&&Object.keys(er).every(p=>er[p]===ar[p]);
}
