import {test} from "node:test";
import assert from "node:assert/strict";
import {indexLoanLayoutV1} from "../src/index-loan-ranges-v1.mjs";
test("same-origin field and index separation matches independent byte sets",()=>{
  let cases=0,separated=0;
  for(let count=1;count<=4;count++)for(let stride=1;stride<=5;stride++){
    const fields=[];for(let o=0;o<stride;o++)for(let w=1;w<=stride-o;w++)fields.push([o,w]);
    const regions=[];for(let lo=0;lo<count;lo++)for(let hi=lo+1;hi<=count;hi++)regions.push([lo,hi]);
    function bytes([o,w],[lo,hi]){
      const s=new Set();for(let i=lo;i<hi;i++)for(let x=0;x<w;x++)s.add(3+i*stride+o+x);return s;
    }
    for(const a of fields)for(const b of fields)for(const ar of regions)for(const br of regions){
      const l=indexLoanLayoutV1(3n,BigInt(count),BigInt(stride),...a.map(BigInt));
      const aa=bytes(a,ar),bb=bytes(b,br);
      const expected=[...aa].every(x=>!bb.has(x));
      const actual=l.fieldRangesDisjoint(...[...ar,...b,...br].map(BigInt));
      assert.equal(actual,expected);cases++;separated+=Number(actual);
    }
  }
  assert.ok(cases>10000&&separated>0&&separated<cases);
  console.log(JSON.stringify({cases,separated}));
});
test("invalid fields and ranges fail even for disjoint indices; 4 GiB endpoint valid",()=>{
  const l=indexLoanLayoutV1(0n,2n,4n,0n,2n),max=(1n<<64n)-1n;
  for(const pair of [[0n,0n],[4n,1n],[-1n,1n],[max,2n],[0,1n]])
    assert.throws(()=>l.fieldRangesDisjoint(0n,1n,...pair,1n,2n),{message:"E_INDEX_LAYOUT"});
  for(const range of [[1n,1n],[0n,3n],[0,1n]])
    assert.throws(()=>l.fieldRangesDisjoint(0n,1n,2n,2n,...range),{message:"E_INDEX_RANGE"});
  assert.equal(l.fieldRangesDisjoint(0n,2n,2n,2n,0n,2n),true);
  assert.equal(l.fieldRangesDisjoint(0n,2n,1n,2n,0n,2n),false);
  const end=indexLoanLayoutV1((1n<<32n)-4n,1n,4n,0n,2n);
  assert.equal(end.fieldRangesDisjoint(0n,1n,2n,2n,0n,1n),true);
});
