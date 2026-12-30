// Compiler-host geometry only. No runtime loan or provenance authority.
// The caller must independently prove common live allocation, layout and
// complete index-range coverage for the whole lifetime.
const CAP=1n<<32n, MAX=(1n<<64n)-1n;
const u64=x=>typeof x==="bigint"&&x>=0n&&x<=MAX;
export function indexLoanLayoutV1(base,count,stride,offset,width) {
  if(![base,count,stride,offset,width].every(u64)||count===0n||stride===0n||width===0n||
     offset+width>stride||base+count*stride>CAP)throw new RangeError("E_INDEX_LAYOUT");
  const range=(lo,hi)=>{
    if(!u64(lo)||!u64(hi)||lo>=hi||hi>count)throw new RangeError("E_INDEX_RANGE");
  };
  return Object.freeze({
    fieldBytes(index){
      if(!u64(index)||index>=count)throw new RangeError("E_INDEX_RANGE");
      const lo=base+index*stride+offset;
      return Object.freeze([lo,lo+width]);
    },
    rangesDisjoint(lo,hi,otherLo,otherHi){
      range(lo,hi);range(otherLo,otherHi);
      return hi<=otherLo||otherHi<=lo;
    },
    // Same validated allocation, origin, count and stride ONLY. The caller
    // must prove identity, nominal layout, lifetime and index coverage.
    fieldRangesDisjoint(lo,hi,otherOffset,otherWidth,otherLo,otherHi){
      range(lo,hi);range(otherLo,otherHi);
      if(!u64(otherOffset)||!u64(otherWidth)||otherWidth===0n||otherOffset+otherWidth>stride)
        throw new RangeError("E_INDEX_LAYOUT");
      return hi<=otherLo||otherHi<=lo||offset+width<=otherOffset||otherOffset+otherWidth<=offset;
    }
  });
}
