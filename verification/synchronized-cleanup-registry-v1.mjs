import assert from 'node:assert/strict';
const permutations=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
for(const p of permutations){let occupied=true,cancel=false;const result=[0,0,0];for(const op of p){if(op===2){result[2]=+cancel;occupied=false;}else if(occupied&&!cancel){cancel=true;result[op]=1;}}
  assert.equal(result[0]+result[1],result[2]);console.log(p.join('')+'\t'+result.join(''));
}
