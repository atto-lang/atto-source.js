import assert from 'node:assert/strict';
let cases=0,calls=0,cancellations=0,ticks=0;
for(let na=1;na<=2;na++)for(let nb=1;nb<=2;nb++)for(let budget=1;budget<=2;budget++)for(let cancel=0;cancel<=4;cancel++)for(let target=0;target<2;target++)for(let discard=0;discard<2;discard++){
  const remaining=[na,nb],cancelled=[false,false];let next=0,accepted=false,trace='';
  for(let step=0;step<5;step++){
    if(step===cancel&&remaining[target]>0){cancelled[target]=true;accepted=true;cancellations++;}
    let selected=-1;
    for(let k=0;k<2;k++){const i=next;next=(next+1)%2;if(remaining[i]){selected=i;break;}}
    if(selected<0)trace+='I';else {remaining[selected]=Math.max(0,remaining[selected]-budget);trace+=remaining[selected]?'P':cancelled[selected]?'C':'D';}
    ticks++;
  }
  assert.deepEqual(remaining,[0,0]);calls+=na+nb;cases++;
  console.log([na,nb,budget,cancel,target,discard,trace,+accepted,na===1?2:12,nb===1?2:12].join('\t'));
}
assert.deepEqual([cases,calls,cancellations,ticks],[160,480,62,800]);
