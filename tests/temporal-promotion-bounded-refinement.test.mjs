import test from 'node:test';
import assert from 'node:assert/strict';
import {TemporalControlRef32Table as Heap,make_promotion_source as make,promotion_source_bytes as bytes} from '../src/temporal-control-ref32-v1.mjs';

// Bounded differential check: independent slot/byte/token model.
// Trusted synchronous host only; no OOM, worker, or guest ABI claim.
test('promotion refines bounded sequential model over six operations',()=>{
  const actions=['p0','p1','d0','d1','stop'];
  let cases=0,steps=0,denials=0,success=0,checks=0;
  const check=(c,m)=>{checks++;assert.ok(c,m)};
  for(let cap=1;cap<=2;cap++)for(let budget=1;budget<=3;budget++)for(let gen=1;gen<=2;gen++)
  for(let code=0;code<5**6;code++){
    const h=new Heap(cap,budget,2,gen),ss=[make(new Uint8Array([17])),make(new Uint8Array([23,24]))];
    const tokens=[true,true],tickets=[null,null],sizes=[1,2],slots=[],free=[];
    let open=true,used=0,k=code;cases++;
    for(let depth=0;depth<6;depth++){
      const act=actions[k%5];k=Math.floor(k/5);steps++;
      const before=JSON.stringify(h.stats());
      if(act==='stop'){
        h.stop();open=false;used=0;tickets.fill(null);
        for(const s of slots)s.live=false;
      }else{
        const i=Number(act[1]);
        if(act[0]==='p'){
          const expected=!tokens[i]?'E_TEMPORAL_SOURCE':!open?'E_TEMPORAL_CLOSED':
            sizes[i]>budget-used?'E_TEMPORAL_BUDGET':
            !free.length&&slots.length>=cap?'E_CONTROL_REF32_FULL':null;
          let result=null,error=null;
          try{result=h.promote_bytes(ss[i]);}catch(e){error=e.message;}
          if(expected){
            denials++;check(error===expected,'denial diagnostic');
            check(JSON.stringify(h.stats())===before,'denial changed heap');
          }else{
            success++;check(!error&&result!==null,'success expected');
            let j;if(free.length)j=free.pop();else{j=slots.length;slots.push({generation:1,live:false});}
            slots[j].live=true;tickets[i]={j,result};tokens[i]=false;used+=sizes[i];
            check(result.word===slots[j].generation*1048576+j+1,'generation/slot identity');
            h.with_loan(result,'read',v=>{
              for(let z=0;z<sizes[i];z++)check(v.read(z)===(i?23+z:17),'promoted value');
            });
          }
        }else if(open&&tickets[i]){
          const {j,result}=tickets[i];h.destroy(result);used-=sizes[i];slots[j].live=false;
          if(slots[j].generation<gen){slots[j].generation++;free.push(j);}
          tickets[i]=null;
        }
      }
      for(let i=0;i<2;i++){
        let observed=null;
        try{observed=Array.from(bytes(ss[i]));}catch(e){check(e.message==='E_TEMPORAL_SOURCE','source diagnostic');}
        check(tokens[i]?JSON.stringify(observed)===JSON.stringify(i?[23,24]:[17]):observed===null,'source conservation');
      }
      const stats=h.stats();
      check(stats.phase===(open?'open':'retired'),'phase');
      check(stats.bytes===used&&stats.slots===tickets.filter(Boolean).length&&stats.loans===0&&stats.draining===0,'heap conservation');
    }
  }
  assert.deepEqual({cases,steps,denials,success,checks},{cases:187500,steps:1125000,denials:322300,success:127700,checks:6209574});
});
