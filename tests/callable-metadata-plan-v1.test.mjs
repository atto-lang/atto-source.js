import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build,CAP} from '../src/callable-metadata-plan-v1.mjs';
test('all 16-slot subsets in both lexical orders',()=>{
  const types=['i64','boolean','string'];
  const schema=Array.from({length:CAP},(_,i)=>({name:'s'+i,type:types[i%3],hasDefault:true}));
  let checked=0;
  for(let mask=0;mask<1<<CAP;mask++)for(const reverse of [false,true]){
    const order=Array.from({length:CAP},(_,i)=>reverse?CAP-1-i:i).filter(i=>mask&(1<<i));
    const items=order.map(i=>({name:schema[i].name,type:schema[i].type}));
    const plan=build(schema,items,['args']);
    assert.equal(plan.status,'ok');assert.equal(plan.supplied,order.length);
    assert.deepEqual(plan.mapping,order);assert.equal(plan.defaults,65535^mask);
    checked++;
  }
  assert.equal(checked,131072);
});
test('reject malformed shape without partial plan',()=>{
  const s=[{name:'a',type:'i64',hasDefault:true},{name:'b',type:'boolean',hasDefault:false}];
  const a={name:'a',type:'i64'},b={name:'b',type:'boolean'};
  const invalid=[
    [s,[a],[],'missing'],[s,[b,a,a],[],'duplicate'],[s,[b,{name:'a',type:'string'}],[],'type'],
    [s,[b,{name:'unknown',type:'i64'}],[],'unknown'],[s,[b],['a'],'schema'],
    [[s[0],s[0]],[a],[],'schema'],[[{...s[0],name:'self'}],[],[],'schema'],
    [[],[],[],'schema'],[Array(17).fill(s[0]),[],[],'limit'],
    [[{...s[0],hasDefault:1}],[],[],'schema']
  ];
  for(const [schema,items,ordinary,status] of invalid)assert.deepEqual(build(schema,items,ordinary),{status,supplied:0,defaults:0,mapping:[]});
  const p=build(s,[b],[]);
  assert.deepEqual(p,{status:'ok',supplied:1,defaults:1,mapping:[1]});
  assert.ok(Object.isFrozen(p)&&Object.isFrozen(p.mapping));
  s[1].name='other'; b.name='other';assert.deepEqual(p.mapping,[1]);
});
test('mixed required/default slots deny without partial plans',()=>{
  const types=['i64','boolean','string'];
  let checked=0,denied=0;
  for(let mask=0;mask<1<<CAP;mask++){
    const required=1<<(mask%CAP);
    const schema=Array.from({length:CAP},(_,i)=>({name:'s'+i,type:types[i%3],hasDefault:!(required&(1<<i))}));
    for(const reverse of [false,true]){
      const order=Array.from({length:CAP},(_,i)=>reverse?CAP-1-i:i).filter(i=>mask&(1<<i));
      const items=order.map(i=>({name:schema[i].name,type:schema[i].type}));
      const plan=build(schema,items,['args']);
      if(!(mask&required)){
        assert.deepEqual(plan,{status:'missing',supplied:0,defaults:0,mapping:[]});
        denied++;
      } else {
        assert.deepEqual(plan,{status:'ok',supplied:order.length,defaults:65535^mask,mapping:order});
      }
      checked++;
    }
  }
  assert.equal(checked,131072);assert.equal(denied,81920);
});
