import test from 'node:test';
import assert from 'node:assert/strict';
import {openSync,closeSync,fstatSync} from 'node:fs';
import {compileAttachedStruct} from '../src/attached-struct-v1.mjs';

const options={ownedScalarStorage:true,constructorDelegation:true};
const source=`define struct Six { int a; int b; int c; int d; int e; int f; } with {
constructor(int n){constructor(true,n);}
constructor(bool flag,int n){if(flag){self.b=n;self.a=n+1;}else{self.a=n;self.b=n+1;}self.f=n;self.c=n;self.e=n;self.d=n;}
} pub fnc main():int { let p = Six::make(40); return p.a+p.b; }`;
async function compile(src){
  const js=compileAttachedStruct(src,options);
  return (await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'))).main;
}
function* permutations(slots){
  if(!slots.length)yield [];
  for(const i of slots)
    for(const rest of permutations(slots.filter(j=>i!==j)))yield [i,...rest];
}
test('all six-field acquisition orders, every failure boundary and success',async()=>{
  let cases=0;
  for(const order of permutations([0,1,2,3,4,5])){
    const body=order.map(i=>'self.'+'abcdef'[i]+'=n+'+i+';').join('');
    const run=await compile(source.replace(/if\(flag\).*?self.d=n;/,body));
    for(let fail=0;fail<=6;fail++){
      const acquired=[],released=[],error=new Error('allocation failed');
      const storage={
        acquire(i,v){
          if(acquired.length===fail)throw error;
          assert.equal(v,40n+BigInt(i));
          acquired.push(i);
          return i;
        },
        release(i){released.push(i);}
      };
      if(fail===6)assert.equal(run(storage),81n);
      else assert.throws(()=>run(storage),e=>e===error);
      assert.deepEqual(acquired,order.slice(0,fail));
      assert.deepEqual(released,acquired.reverse());
      cases++;
    }
  }
  assert.equal(cases,5040);
});
test('real file descriptors close before failure reaches caller on both branches',async()=>{
  for(const flag of [true,false]){
    const run=await compile(source.replace('constructor(true,n)','constructor('+flag+',n)'));
    const slots=[],fds=[],closed=[],failure=new Error('sixth');
    assert.throws(()=>run({
      acquire(i){
        if(slots.length===5)throw failure;
        slots.push(i);
        const fd=openSync(new URL(import.meta.url),'r');
        fds.push(fd);
        return fd;
      },
      release(fd){closeSync(fd);closed.push(fd);}
    }),e=>e===failure);
    assert.deepEqual(slots,flag?[1,0,5,2,4]:[0,1,5,2,4]);
    assert.deepEqual(closed,fds.reverse());
    for(const fd of fds)assert.throws(()=>fstatSync(fd),{code:'EBADF'});
  }
});
test('take retains storage, copy owns new storage, replacement commits only after success',async()=>{
  const program=tail=>source.replace('return p.a+p.b;',tail);
  for(const [tail,fail,expected] of [
    ['const q=take! p; return q.a+q.b;',Infinity,[5,4,3,2,1,0]],
    ['const q=copy! p; return q.a+q.b;',Infinity,[11,10,9,8,7,6,5,4,3,2,1,0]],
    ['set p <- Six::make(40); return p.a+p.b;',Infinity,[5,4,3,2,1,0,11,10,9,8,7,6]],
    ['set p <- Six::make(40); return p.a+p.b;',8,[7,6,5,4,3,2,1,0]]
  ]){
    const run=await compile(program(tail)),closed=[];
    let n=0;
    const storage={acquire(){if(n===fail)throw new Error('injected');return n++;},release(i){closed.push(i);}};
    if(Number.isFinite(fail))assert.throws(()=>run(storage),/injected/);
    else assert.equal(run(storage),81n);
    assert.deepEqual(closed,expected);
  }
  for(const tail of ['const q=take! p; return p.a;','const q=take! p; const r=take! p; return r.a;',
    'const q=Six::make{1,2,3,4,5,6}; return q.a;'])
    assert.throws(()=>compileAttachedStruct(program(tail),options),/E_ATTACHED_STRUCT/);
});
test('checked guest overflow survives failing cleanup and older slots still drain',async()=>{
  const run=await compile(source.replace('self.e=n;','self.e=n+9223372036854775807;'));
  const closed=[];
  assert.throws(()=>run({acquire:i=>i,release(i){closed.push(i);throw new Error('drop');}}),/E_OVERFLOW/);
  assert.deepEqual(closed,[2,5,0,1]);
});
