import * as api from '../src/cleanup-capture-map.mjs';
// Arithmetic composition only: no destructor, allocation or compiler claim.
function verifyRollback(api){
 const {prefix_mask,valid_mask,next_init,next_drop,complete}=api;
 const check=(b,m)=>{if(!b)throw Error(m)};
 let histories=0,initializations=0,drops=0,rejects=0,invalidInputs=0;
 for(let cap=0;cap<=64;cap++)for(let stop=0;stop<=cap;stop++){
   let mask=0n;const live=[];
   for(let i=0;i<stop;i++){
     const ordinal=next_init(cap,mask);check(ordinal===i,"init ordinal");check(!complete(cap,mask),"early commit");
     mask|=1n<<BigInt(ordinal);live.push(i);check(mask===prefix_mask(i+1)&&valid_mask(cap,mask),"init prefix");initializations++;
   }
   check(complete(cap,mask)===(stop===cap),"publication");
   for(let i=stop-1;i>=0;i--){
     const ordinal=next_drop(cap,mask);check(ordinal===i&&live.pop()===i,"reverse drop");
     mask&=~(1n<<BigInt(ordinal));check(mask===prefix_mask(i)&&valid_mask(cap,mask),"refund prefix");drops++;
     if(i>0){
       const hole=mask&~1n;
       if(i>1){check(!valid_mask(cap,hole)&&next_init(cap,hole)===-1&&next_drop(cap,hole)===-1&&!complete(cap,hole),"hole");rejects++;}
     }
   }
   check(mask===0n&&live.length===0&&next_drop(cap,mask)===-1,"empty");
   histories++;
 }
 const hostile={valueOf(){throw Error("coercion")},toString(){throw Error("coercion")}};
 for(const x of [hostile,Object(1n),Symbol("bad"),1n,undefined,null,2**53]){
   check(!valid_mask(x,0n)&&next_init(x,0n)===-1&&next_drop(x,0n)===-1&&!complete(x,0n),"invalid capacity");
   let denied=false;try{prefix_mask(x)}catch(e){denied=e instanceof RangeError}check(denied,"invalid prefix");invalidInputs++;
 }
 for(const x of [hostile,Object(1n),Symbol("bad"),NaN,1n<<100n]){
   check(!valid_mask(64,x)&&next_init(64,x)===-1&&next_drop(64,x)===-1&&!complete(64,x),"invalid mask");invalidInputs++;
 }
 return {histories,initializations,drops,rejects,invalidInputs};
}
console.log(JSON.stringify(verifyRollback(api)));
