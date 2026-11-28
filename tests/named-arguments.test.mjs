import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileProgramV2,compileToProgramIRV2,compileProgramIRV2
} from '../src/program-v2.mjs';
import {validateProgramIRV2} from '../src/program-ir-v2.mjs';

const load=source=>import('data:text/javascript;charset=utf-8,'+
  encodeURIComponent(compileProgramV2(source)));

test('named and mixed positional/named calls bind by declaration name',async()=>{
  const source=[
    'pub fnc mix(int a,int b,int c):int{return a*100+b*10+c;}',
    'pub fnc named():int{return mix(c:3,a:1,b:2);}',
    'pub fnc mixed():int{return mix(1,c:3,b:2);}'
  ].join('\n');
  const mod=await load(source);
  assert.equal(mod.named(),123n);
  assert.equal(mod.mixed(),123n);
  const ir=compileToProgramIRV2(source);
  assert.equal(ir.functions[1].body.kind,'namedCall');
  assert.deepEqual(ir.functions[1].body.paramOrder,[2,0,1]);
  assert.equal(ir.functions[2].body.kind,'namedCall');
  assert.deepEqual(ir.functions[2].body.paramOrder,[0,2,1]);
  assert.deepEqual(validateProgramIRV2(JSON.parse(JSON.stringify(ir))),ir);
  assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(ir))),
    compileProgramV2(source));
});

test('qualified typed calls reorder values without losing formal types',async()=>{
  const source=[
    'define module choose as',
    '  pub fnc pick(int yes,bool enabled,int no):int{return enabled ? yes : no;}',
    'end',
    'pub fnc run():int{return choose.pick(no:9,enabled:true,yes:4);}'
  ].join('\n');
  const mod=await load(source);
  assert.equal(mod.run(),4n);
  const call=compileToProgramIRV2(source).functions[1].body;
  assert.equal(call.kind,'namedCall');
  assert.deepEqual(call.paramOrder,[2,1,0]);
});

test('named argument lowering preserves lexical evaluation order before ABI reorder',async()=>{
  const source=[
    'fnc pick(int a,int b):int{return a;}',
    'pub fnc overflowFirst():int{return pick(b:9223372036854775807+1,a:Integer.rem(1, 0));}',
    'pub fnc zeroFirst():int{return pick(a:Integer.rem(1, 0),b:9223372036854775807+1);}'
  ].join('\n');
  const mod=await load(source);
  assert.throws(()=>mod.overflowFirst(),/ORES_I64_OVERFLOW/);
  assert.throws(()=>mod.zeroFirst(),/ORES_I64_DIVISION_BY_ZERO/);
});

test('source binding fails closed for malformed labels and unsupported intrinsic names',()=>{
  const invalid=[
    'fnc f(int a,int b):int{return a;} pub fnc x():int{return f(a:1,2);}',
    'fnc f(int a,int b):int{return a;} pub fnc x():int{return f(z:1,b:2);}',
    'fnc f(int a,int b):int{return a;} pub fnc x():int{return f(1,a:2);}',
    'fnc f(int a,int b):int{return a;} pub fnc x():int{return f(a:1,a:2);}',
    'fnc f(int a,int b):int{return a;} pub fnc x():int{return f(a:1);}',
    'fnc f(int a,int b):int{return a;} pub fnc x():int{return f(a:1,b:2,c:3);}',
    'pub fnc x():Option<int>{return Option.some(value:1);}',
    'pub fnc x():Option<int>{return Some(value:1);}'
  ];
  for(const source of invalid)
    assert.throws(()=>compileProgramV2(source),/error: program v2:/,source);
});

test('direct namedCall IR validates a complete permutation and formal-slot typing',()=>{
  const source=[
    'fnc choose(bool enabled,int value):int{return enabled ? value : 0;}',
    'pub fnc run():int{return choose(value:7,enabled:true);}'
  ].join('\n');
  const good=compileToProgramIRV2(source);
  const body=good.functions[1].body;
  assert.equal(body.kind,'namedCall');
  assert.deepEqual(body.paramOrder,[1,0]);
  const mutate=edit=>{
    const ir=JSON.parse(JSON.stringify(good));
    edit(ir.functions[1].body);
    return ir;
  };
  for(const ir of [
    mutate(x=>{x.paramOrder=[0,0];}),
    mutate(x=>{x.paramOrder=[-0,1];}),
    mutate(x=>{x.paramOrder=[0,2];}),
    mutate(x=>{x.paramOrder=[0];}),
    mutate(x=>{x.args.pop();}),
    mutate(x=>{x.target=-0;}),
    mutate(x=>{x.extra=true;}),
    mutate(x=>{x.args[0]={kind:'bool',value:true};})
  ]) assert.throws(()=>compileProgramIRV2(ir),/error: program IR:/);
});

test('ordinary positional calls keep the stable legacy call IR shape',()=>{
  const ir=compileToProgramIRV2(
    'fnc f(int a,int b):int{return a+b;} pub fnc g():int{return f(1,2);}'
  );
  assert.deepEqual(Object.keys(ir.functions[1].body).sort(),['args','kind','target']);
  assert.equal(ir.functions[1].body.kind,'call');
  assert.equal(Object.hasOwn(ir.functions[1].body,'paramOrder'),false);
});

function* permutations(xs){
  if(xs.length===0){yield [];return;}
  for(let i=0;i<xs.length;i++){
    for(const rest of permutations(xs.filter((_,j)=>j!==i)))yield [xs[i],...rest];
  }
}

test('generated named-call plan refinement through five parameters',async()=>{
  // Source expression order is independent of the formal slot order.
  // Every suffix permutation is checked after every possible positional prefix.
  for(let n=1;n<=5;n++){
    const names=['a','b','c','d','e'].slice(0,n);
    const prefix='fnc f('+names.map(k=>'int '+k).join(',')+'):int{return '+
      names.map((k,i)=>k+'*'+(10**(n-i-1))).join('+')+';} ';
    const want=BigInt(names.map((_,i)=>i+1).join(''));
    for(let k=0;k<=n;k++){
      const initial=names.slice(0,k).map((_,i)=>i);
      const tail=names.slice(k).map((_,i)=>k+i);
      for(const order of permutations(tail)){
        const slots=[...initial,...order];
        const args=[...initial.map(i=>String(i+1)),...order.map((i,j)=>names[i]+(j%2?'=':':')+(i+1))];
        const source=prefix+'pub fnc main():int{return f('+args.join(',')+');}';
        const ir=compileToProgramIRV2(source);
        const call=ir.functions[1].body;
        assert.equal(call.kind,k===n?'call':'namedCall',source);
        if(k!==n)assert.deepEqual(call.paramOrder,slots,source);
        const m=await load(source);
        assert.equal(m.main(),want,source);
        if(k!==n){
          const corrupt=JSON.parse(JSON.stringify(ir));
          corrupt.functions[1].body.paramOrder[0]=n;
          assert.throws(()=>compileProgramIRV2(corrupt),/error: program IR:/,source);
          if(n>1){
            const duplicate=JSON.parse(JSON.stringify(ir));
            duplicate.functions[1].body.paramOrder[1]=duplicate.functions[1].body.paramOrder[0];
            assert.throws(()=>compileProgramIRV2(duplicate),/error: program IR:/,source);
          }
        }
      }
    }
  }
});

test('zero-argument direct call does not acquire a fabricated slot',async()=>{
  const source='fnc f():int{return 42;} pub fnc main():int{return f();}';
  const ir=compileToProgramIRV2(source);
  assert.equal(ir.functions[1].body.kind,'call');
  assert.deepEqual(ir.functions[1].body.args,[]);
  assert.equal((await load(source)).main(),42n);
  assert.throws(()=>compileProgramV2(source.replace('f();','f(a=1);')),/error: program v2:/);
});
