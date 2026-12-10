import assert from 'node:assert/strict';
let cases=0,calls=0;
for(let mask=0;mask<4;mask++)for(let first=0;first<2;first++){
  const a=+(!!(mask&1)),b=+(!!(mask&2));
  const observations=first?'021':'0221';
  console.log([mask,first,observations,a,b].join('\t'));cases++;calls+=a+b;
}
assert.deepEqual([cases,calls],[8,8]);
