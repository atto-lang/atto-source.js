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
