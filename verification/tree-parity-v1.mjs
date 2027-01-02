// Independent HOST_REFERENCE_ONLY model; not Atto-generated JavaScript.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const parents=[0,0,0,1,2,4], nodes=[0,3,5];
const cap=[[3,3],[2,2],[3,3],[2,2],[2,3],[3,3]], q=[[2,1],[1,2]];
function debt(owners){
  const result=parents.map(()=>[0,0]);
  owners.forEach((node,i)=>{
    if(node<0)return;
    for(;;){result[node][0]+=q[i][0];result[node][1]+=q[i][1];if(node===0)break;node=parents[node];}
  });
  return result;
}
function fits(used){return used.every((counts,n)=>counts.every((c,p)=>c<=cap[n][p]));}
const histories=18**4, hash=createHash('sha256');let accepted=0,denied=0;
for(let h=0;h<histories;h++){
  let owners=[-1,-1], code=h, row=String(h);
  for(let j=0;j<4;j++){
    const a=code%18,i=a%2,op=Math.floor(a/2);code=Math.floor(code/18);
    const next=owners.slice();let eligible=false;
    if(op<3&&owners[i]<0){next[i]=nodes[op];eligible=true;}
    else if(op>=3&&op<6&&owners[i]>=0&&owners[i]!==nodes[op-3]){next[i]=nodes[op-3];eligible=true;}
    else if(op===6&&owners[i]>=0){next[i]=-1;eligible=true;}
    const ok=eligible&&fits(debt(next));
    if(ok){owners=next;accepted++;}else denied++;
    row+='\t'+Number(ok)+','+debt(owners).flat().join(',');
  }
  hash.update(row+'\n');
}
const digest=hash.digest('hex');
assert.deepEqual([accepted,denied,digest],[133524,286380,'15b567505ebbe820d9af35bdb71ec495b41fd3f7c45cf8ed00f1bb846fbca913']);
console.log(`CBC_TREE_JS_PASS histories=${histories} operations=${histories*4} accepted=${accepted} denied=${denied} digest=${digest}`);
