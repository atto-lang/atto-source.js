import assert from 'node:assert/strict';
const permutations=[[2,1,0],[2,0,1],[1,2,0],[1,0,2],[0,2,1],[0,1,2]];
function plan(mask,live){
  const needs=u=>(mask>>>(3*u))&7;
  for(let u=0;u<3;u++)if((live&(1<<u))&&(needs(u)&~live))return null;
  for(const p of permutations){
    const seq=p.filter(u=>live&(1<<u));let remaining=live,valid=true;
    for(const u of seq){for(let v=0;v<3;v++)if((remaining&(1<<v))&&(needs(v)&(1<<u)))valid=false;remaining^=1<<u;}
    if(valid)return seq;
  }
  return null;
}
let cases=0,admitted=0,callbacks=0,explicit=0,fallback=0,chunk='';
for(let mask=0;mask<512;mask++)for(let live=0;live<8;live++){
  const seq=plan(mask,live);
  for(let budget=0;budget<4;budget++)for(let inside=0;inside<2;inside++){
    cases++;chunk += [mask,live,budget,inside].join('\t')+'\t';
    if(seq===null)chunk+='REJECT\n';
    else {admitted++;const prefix=Math.min(budget,seq.length);callbacks+=seq.length;explicit+=prefix;fallback+=seq.length-prefix;
      chunk += [prefix,seq.length-prefix,seq.join('')].join('\t')+'\n';}
    if(chunk.length>=65536){process.stdout.write(chunk);chunk='';}
  }
}
process.stdout.write(chunk);
assert.deepEqual([cases,admitted,callbacks,explicit,fallback],[32768,6408,3288,2172,1116]);
