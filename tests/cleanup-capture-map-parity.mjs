import * as api from '../src/cleanup-capture-map.mjs';
function checkParity(api){
  const {prefix_mask:capturePrefix,valid_mask:captureValid,next_init:captureNextInit,next_drop:captureNextDrop,complete:captureComplete}=api;
  let comparisons=0,invalid=0;
  const check=(b,msg)=>{if(!b)throw Error(msg)};
  function compare(cap,mask){
    const domain=Number.isSafeInteger(cap)&&cap>=0&&cap<=64&&typeof mask==="bigint"&&mask>=0n&&mask<2n**64n;
    let valid=domain,n=0,zero=false;
    if(domain){
      const bits=mask.toString(2).split("").reverse();
      for(let i=0;i<bits.length;i++){
        if(bits[i]==="1"){if(zero||i>=cap)valid=false;n++}
        else zero=true;
      }
    }
    check(captureValid(cap,mask)===valid,"valid");
    check(captureNextInit(cap,mask)===(valid&&n<cap?n:-1),"init");
    check(captureNextDrop(cap,mask)===(valid?n-1:-1),"drop");
    check(captureComplete(cap,mask)===(valid&&n===cap),"complete");
    comparisons++;
  }
  for(let cap=0;cap<=12;cap++)for(let mask=0;mask<4096;mask++)compare(cap,BigInt(mask));
  for(let cap=0;cap<=64;cap++){
    let mask=0n;
    for(let k=0;k<=cap;k++){
      check(capturePrefix(k)===mask,"prefix");
      compare(cap,mask);
      for(let bit=0;bit<64;bit++)compare(cap,mask^(1n<<BigInt(bit)));
      if(k<cap)mask|=1n<<BigInt(k);
    }
  }
  for(const cap of [-1,65,1.5,NaN,Infinity,"1",1n]){
    compare(cap,0n);compare(cap,2n**64n-1n);
    let thrown=false;try{capturePrefix(cap)}catch(e){thrown=e instanceof RangeError}check(thrown,"invalid count");invalid++;
  }
  for(const mask of [-1n,2n**64n,2n**100n,0,1,"1",null,undefined,{}]){compare(64,mask);invalid++;}
  return {comparisons,invalid};
}
const result=checkParity(api);
if(result.comparisons!==192696||result.invalid!==16)throw Error('coverage drift');
console.log(JSON.stringify(result));
