import test from 'node:test';
import assert from 'node:assert/strict';
import {planContextualMake} from '../src/contextual-struct-construction.mjs';
function checkPlanner(plan) {
  const perm = a => a.length ? a.flatMap((x,i)=>perm(a.filter((_,j)=>i!==j)).map(p=>[x,...p])) : [[]];
  let positives=0, negatives=0;
  const demand=(ok,label)=>{if(!ok)throw Error(label)};
  const reject=(owner,entries)=>{try{plan(owner,entries)}catch(e){demand(e.message.startsWith('E_ATTACHED_STRUCT: '),'wrong diagnostic');negatives++;return}throw Error('invalid plan admitted')};
  for(let n=0;n<=4;n++){
    const fields=Array.from({length:n},(_,i)=>({name:'f'+i,type:i%2?'bool':'int'}));
    const indexes=fields.map((_,i)=>i);
    for(const assignment of perm(indexes)){
      const formals=Array(n);assignment.forEach((slot,idx)=>{formals[slot]={type:fields[idx].type}});
      const ctor={id:'_c0',formals,fieldParams:assignment};
      const owner={fields,ctors:[ctor]};
      for(const order of perm(indexes)){
        const entries=order.map(i=>fields[i]);
        const result=plan(owner,entries);
        const expected=Array(n);assignment.forEach((slot,idx)=>{expected[slot]=order.indexOf(idx)});
        demand(result.id===ctor.id&&JSON.stringify(result.order)===JSON.stringify(expected),'wrong plan');
        positives++;
        reject({...owner,ctors:[ctor,{...ctor,id:'_c1'}]},entries);
      }
      if(n>0){
        reject({...owner,ctors:[{...ctor,id:''}]},fields);
        reject({...owner,fields:[...fields.slice(0,-1),null]},fields);
        reject(owner,[...fields.slice(0,-1),null]);
        reject({...owner,ctors:[{...ctor,formals:null}]},fields);
        reject({...owner,ctors:[ctor,{...ctor}]},fields);
        if(n>1)reject({...owner,fields:[fields[0],fields[0],...fields.slice(2)]},fields);
      }
    }
  }
  return {positives,negatives};
}
test('bounded exhaustive contextual constructor permutation and rejection census',()=>assert.deepEqual(checkPlanner(planContextualMake),{"positives":618,"negatives":815}));

test('sparse or invalid metadata never silently hides alongside a valid constructor',()=>{
  const fields=[{name:'x',type:'int'},{name:'y',type:'bool'}];
  const valid={id:'_c0',formals:[{type:'int'},{type:'bool'}],fieldParams:[0,1]};
  const sparseFormals=Array(2);sparseFormals[0]={type:'int'};
  const sparseSlots=Array(2);sparseSlots[0]=0;
  for(const bad of [
    {...valid,id:'_bad',formals:sparseFormals},
    {...valid,id:'_bad',fieldParams:sparseSlots},
    {...valid,id:'_bad',fieldParams:[0,2]},
    {...valid,id:'_bad',fieldParams:[0,-1]},
    {...valid,id:'_bad',fieldParams:[0,1.5]},
  ]) assert.throws(()=>planContextualMake({fields,ctors:[valid,bad]},fields),/E_ATTACHED_STRUCT/);
  const legitimateNonBijective={id:'_other',formals:[{type:'int'},{type:'bool'}],fieldParams:[0,0]};
  assert.deepEqual(planContextualMake({fields,ctors:[valid,legitimateNonBijective]},fields),{id:'_c0',order:[0,1]});
  assert.throws(()=>planContextualMake({fields,ctors:[valid,{...legitimateNonBijective,id:valid.id}]},fields),/E_ATTACHED_STRUCT/);
});
