import assert from 'node:assert/strict';
import {build,CAP} from '../src/callable-metadata-plan-v1.mjs';
const active=[0,2,4,6,9,11,13,15], types=['i64','boolean','string'];
const schema=Array.from({length:CAP},(_,j)=>({name:'s'+j,type:types[j%3],hasDefault:true}));
let paths=0,checked=0,denied=0;
function visit(order,mask){
  paths++;
  const items=order.map(j=>({name:schema[j].name,type:schema[j].type}));
  function verify(input,status){
    const p=build(schema,input,['args']);checked++;
    if(status!=='ok'){denied++;assert.deepEqual(p,{status,supplied:0,defaults:0,mapping:[]});}
    else assert.deepEqual(p,{status,supplied:order.length,defaults:65535^mask,mapping:order});
  }
  verify(items,'ok');schema[0].hasDefault=schema[15].hasDefault=false;
  verify(items,(mask&0x8001)===0x8001?'ok':'missing');schema[0].hasDefault=schema[15].hasDefault=true;
  verify([...items,{name:'unknown',type:'i64'}],'unknown');
  if(order.length){verify([...items,items[0]],'duplicate');const j=order.at(-1);verify([...items.slice(0,-1),{name:'s'+j,type:types[(j+1)%3]}],'type');}
  for(const j of active){const bit=1<<j;if(!(mask&bit))visit([...order,j],mask|bit);}
}
visit([],0);assert.equal(paths,109601);assert.equal(checked,548003);console.log(`paths=${paths} checks=${checked} denied=${denied}`);
