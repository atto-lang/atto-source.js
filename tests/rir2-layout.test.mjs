import {test} from 'node:test';
import assert from 'node:assert/strict';
import {flattenLayout,lowerLayout} from '../src/rir2-layout.mjs';

const owned={ownership:'owned',mutable:true};
const scalar=value=>({...owned,kind:'scalar',type:'mod8',value});
const array=(...items)=>({...owned,kind:'array',length:items.length,items});
const record=fields=>({...owned,kind:'record',fields:Object.entries(fields).map(([name,node])=>({name,node}))});
const pair=()=>record({left:scalar(255n),right:scalar(2n)});
const root=()=>record({points:array(pair(),pair()),mask:{...scalar(7n),mutable:false}});
const add={op:'a',dst:'points[0].left',src:'points[1].right'};
const xor={op:'x',dst:'points[1].right',src:'mask'};

test('array of records lowers by declaration order and restores private state',async()=>{
  const tree=root();
  const result=lowerLayout(tree,[{repeat:2,body:[add,xor]}]);
  assert.equal(result.rir,'RIR2 08 05\na0003\nx0304\na0003\nx0304\n');
  assert.equal(result.certificate,'INV2 08 05\nx0304\ns0003\nx0304\ns0003\n');
  assert.equal(result.paths.get('points[1].right'),'v3');
  const {forward,inverse}=await import('data:text/javascript,'+encodeURIComponent(result.module));
  const r=result.initial;
  forward(r);
  assert.deepEqual([...r],[6n,2n,255n,2n,7n]);
  assert.deepEqual([...lowerLayout(tree,[add]).initial],[255n,2n,255n,2n,7n]);
  inverse(r);
  assert.deepEqual([...r],[255n,2n,255n,2n,7n]);
});

test('reject aliasing, cycles, missing fields and nonuniform layout',()=>{
  const a=pair(),cycle=pair();
  cycle.fields[0].node=cycle;
  const duplicate=pair();
  duplicate.fields[1].name='left';
  const mixed=pair();
  mixed.fields[1].node.type='mod16';
  const accessor=pair();
  Object.defineProperty(accessor.fields[0],'node',{get(){assert.fail('getter called');}});
  for (const bad of [record({a,b:a}),cycle,duplicate,mixed,accessor,
       record({a:array(scalar(1n),pair())}),record({a:array(pair(),record({right:scalar(1n),left:scalar(2n)}))}),
       record({a:{...array(pair(),pair()),length:3}}),record({'a.b':pair()}),
       record({a:array(...Array.from({length:17},()=>scalar(0n)))}),
       record({a:array(...Array.from({length:9},pair))}),
       record({a:{...pair(),ownership:'borrowed'}}),record({a:scalar(256n),b:scalar(1n)})])
    assert.throws(()=>flattenLayout(bad),TypeError);
});

test('paths select unambiguous distinct leaves and honor ancestor immutability',()=>{
  for(const src of ['points[0].left','points[00].right','points[2].left','points[0]',
                     'points[-1].left','points.left','points[0].left.extra','unknown'])
    assert.throws(()=>lowerLayout(root(),[{...add,src}]),TypeError);
  const tree=root();
  tree.fields[0].node.mutable=false;
  assert.throws(()=>lowerLayout(tree,[add]),TypeError);
  assert.throws(()=>lowerLayout(root(),[{...xor,op:'w'}]),TypeError);
});

test('bounded unrolling charges nested repeats and sibling instructions',()=>{
  const loop=(repeat,body=[add])=>({repeat,body});
  const full=loop(16,[loop(16)]);
  assert.equal(lowerLayout(root(),[full]).rir.length,11+6*256);
  let deep=add;
  for(let i=0;i<9;i++) deep=loop(1,[deep]);
  for (const steps of [[deep],[full,xor],[xor,full],[loop(0)],[loop(-1)],[loop(1.5)],
       [loop(1,[])],[loop(256,[loop(256)])],[loop(257)],[{...loop(1),op:'x'}],
       [{...add,extra:'skip'}],[{...add,op:'send'}],[]])
    assert.throws(()=>lowerLayout(root(),steps),TypeError);
});
