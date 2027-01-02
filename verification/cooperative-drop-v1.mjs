// Independent permutation oracle and budgeted logical callback simulation.
import assert from 'node:assert/strict';
const permutations=[[2,1,0],[2,0,1],[1,2,0],[1,0,2],[0,2,1],[0,1,2]];
function order(mask,live){
  const needs=u=>(mask>>>(3*u))&7;
  for(let u=0;u<3;u++)if((live&(1<<u))&&(needs(u)&~live))return null;
  for(const p of permutations){
    const seq=p.filter(u=>live&(1<<u));let left=live,ok=true;
    for(const u of seq){for(let v=0;v<3;v++)if((left&(1<<v))&&(needs(v)&(1<<u)))ok=false;left^=1<<u;}
    if(ok)return seq;
  }
  return null;
}
let cases=0,admitted=0,callbacks=0,cancelled=0,paused=0,chunk='';
for(let mask=0;mask<512;mask++)for(let live=0;live<8;live++){
  const seq=order(mask,live);
  for(let trigger=0;trigger<5;trigger++)for(let budget=1;budget<=3;budget++)for(let inside=0;inside<2;inside++){
    chunk += [mask,live,trigger,budget,inside].join('\t')+'\t';cases++;
    if(seq===null)chunk+='REJECT\n';
    else {
      admitted++;let cursor=0,steps=0,request=0;
      if(seq.length)paused++;
      do {
        if(!inside&&cursor>=trigger)request=1;
        const end=Math.min(cursor+budget,seq.length);
        while(cursor<end){if(inside&&cursor===trigger)request=1;cursor++;}
        steps++;if(cursor<seq.length)paused++;
      }while(cursor<seq.length);
      callbacks+=cursor;cancelled+=request;
      chunk += [request,steps,seq.join('')].join('\t')+'\n';
    }
    if(chunk.length>=65536){process.stdout.write(chunk);chunk='';}
  }
}
process.stdout.write(chunk);
assert.deepEqual([cases,admitted,callbacks,cancelled,paused],[122880,24030,12330,3808,10140]);
console.error('CBC_COOP_ORACLE_PASS cases=122880 admitted=24030 callbacks=12330 cancelled=3808 paused=10140');
