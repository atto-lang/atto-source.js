import {test} from "node:test";
import assert from "node:assert/strict";
import {indexLoanLayoutV1} from "../src/index-loan-ranges-v1.mjs";
test("exhaustive index range byte footprints",()=>{
  let layouts=0,cases=0,separated=0,bytePairs=0;
  for(let count=1;count<=5;count++)for(let stride=1;stride<=5;stride++)
    for(let offset=0;offset<stride;offset++)for(let width=1;width<=stride-offset;width++){
      const l=indexLoanLayoutV1(3n,...[count,stride,offset,width].map(BigInt));layouts++;
      for(let lo=0;lo<count;lo++)for(let hi=lo+1;hi<=count;hi++)
        for(let otherLo=0;otherLo<count;otherLo++)for(let otherHi=otherLo+1;otherHi<=count;otherHi++){
          let overlap=false;
          for(let i=lo;i<hi;i++)for(let j=otherLo;j<otherHi;j++){
            const a=3+i*stride+offset,b=3+j*stride+offset;
            assert.deepEqual(l.fieldBytes(BigInt(i)),[BigInt(a),BigInt(a+width)]);
            assert.deepEqual(l.fieldBytes(BigInt(j)),[BigInt(b),BigInt(b+width)]);
            for(let x=a;x<a+width;x++)for(let y=b;y<b+width;y++){bytePairs++;overlap||=x===y;}
          }
          const disjoint=l.rangesDisjoint(...[lo,hi,otherLo,otherHi].map(BigInt));
          assert.equal(disjoint,!overlap);cases++;separated+=Number(disjoint);
        }
    }
  assert.deepEqual([layouts,cases,separated,bytePairs],[175,12985,3920,317044]);
  console.log(JSON.stringify({layouts,cases,separated,bytePairs}));
});
test("invalid and full-width layout/range boundaries",()=>{
  const cap=1n<<32n,max=(1n<<64n)-1n;
  for(const args of [[0n,0n,1n,0n,1n],[0n,1n,0n,0n,1n],[0n,1n,1n,0n,0n],
    [0n,1n,1n,1n,1n],[0n,1n,1n,max,2n],[0n,max,2n,0n,1n],[max,1n,1n,0n,1n],
    [cap-1n,1n,2n,0n,1n],[cap,1n,1n,0n,1n],[0n,1n,2n,0n,3n],
    [0,1n,1n,0n,1n],[-1n,1n,1n,0n,1n],[0n,max+1n,1n,0n,1n]]) {
    assert.throws(()=>indexLoanLayoutV1(...args),{name:"RangeError",message:"E_INDEX_LAYOUT"});
  }
  const l=indexLoanLayoutV1(cap-6n,2n,3n,1n,2n);
  assert.deepEqual(l.fieldBytes(1n),[cap-2n,cap]);
  assert.throws(()=>l.fieldBytes(2n),{name:"RangeError",message:"E_INDEX_RANGE"});
  for(const bad of [[0n,0n],[2n,1n],[0n,3n],[max,max],[0,1n],[-1n,1n]]) {
    assert.throws(()=>l.rangesDisjoint(0n,1n,...bad),{name:"RangeError",message:"E_INDEX_RANGE"});
    assert.throws(()=>l.rangesDisjoint(...bad,0n,1n),{name:"RangeError",message:"E_INDEX_RANGE"});
  }
  assert.equal(l.rangesDisjoint(0n,1n,1n,2n),true);
  assert.equal(l.rangesDisjoint(0n,1n,0n,1n),false);
  const full=indexLoanLayoutV1(0n,cap,1n,0n,1n);
  assert.deepEqual(full.fieldBytes(cap-1n),[cap-1n,cap]);
  assert.throws(()=>full.fieldBytes(cap),{name:"RangeError",message:"E_INDEX_RANGE"});
});
