import assert from 'node:assert/strict';
let cases=0,calls=0,cancels=0;
for(let na=0;na<=2;na++)for(let nb=0;nb<=2;nb++)for(let close=0;close<4;close++)for(let cancel=0;cancel<5;cancel++)for(let target=0;target<2;target++){
  const slots=[{left:na,cancel:false},{left:nb,cancel:false}];let next=0,accepted=false,trace='';
  for(let step=0;step<6;step++){
    if(step===cancel&&slots[target]){slots[target].cancel=true;accepted=true;cancels++;}
    let selected=-1;for(let scan=0;scan<2;scan++){const i=next;next=(next+1)%2;if(slots[i]){selected=i;break;}}
    if(selected<0)trace+='I';else {const s=slots[selected];if(s.left)s.left--;if(s.left)trace+='P';else{trace+=s.cancel?'C':'D';slots[selected]=null;}}
  }
  assert.deepEqual(slots,[null,null]);console.log([na,nb,close,cancel,target,trace,+accepted].join('\t'));cases++;calls+=na+nb;
}
assert.deepEqual([cases,calls,cancels],[360,720,148]);
