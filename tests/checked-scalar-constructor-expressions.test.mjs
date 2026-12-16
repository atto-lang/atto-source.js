import test from 'node:test';
import assert from 'node:assert/strict';
import {compileAttachedStruct} from '../src/attached-struct-v1.mjs';
const cases = [
  [
    "computed earlier field",
    "define struct Pair { int x; int y; } with { constructor(int x){self.x=x;self.y=self.x+2;} mtd int • sum(){return self.x+self.y;} } pub fnc main():int { let p=Pair(20); return p.sum(); }",
    "42",
    {}
  ],
  [
    "zero-arg explicit literal",
    "define struct Pair { int x; int y; } with { constructor(){self.x=20;self.y=22;} mtd int • sum(){return self.x+self.y;} } pub fnc main():int { let p=Pair(); return p.sum(); }",
    "42",
    {}
  ],
  [
    "mixed overload 0",
    "define struct Pair { int x; int y; } with { constructor(){self.x=20;self.y=22;} constructor(int x,int y){self.x=x;self.y=y;} mtd int • sum(){return self.x+self.y;} } pub fnc main():int { let p=Pair(); return p.sum(); }",
    "42",
    {}
  ],
  [
    "mixed overload 2",
    "define struct Pair { int x; int y; } with { constructor(){self.x=20;self.y=22;} constructor(int x,int y){self.x=x;self.y=y;} mtd int • sum(){return self.x+self.y;} } pub fnc main():int { let p=Pair(19,23); return p.sum(); }",
    "42",
    {}
  ],
  [
    "checked branch",
    "define struct Pair { int x; int y; } with { constructor(int x){if x==20 {self.x=x;self.y=22;} else {self.x=40;self.y=2;}} mtd int • sum(){return self.x+self.y;} } pub fnc main():int { let p=Pair(20); return p.sum(); }",
    "42",
    {}
  ],
  [
    "computed delegated terminal",
    "define struct Pair { int x; int y; } with { constructor(){constructor(20);} constructor(int x){self.x=x;self.y=self.x+2;} mtd int • sum(){return self.x+self.y;} } pub fnc main():int { let p=Pair(); return p.sum(); }",
    "42",
    {
      "constructorDelegation": true
    }
  ],
  [
    "fieldwise legacy",
    "define struct Pair { int x; int y; } with { constructor(int x,int y){self.x=x;self.y=y;} mtd int • sum(){return self.x+self.y;} } pub fnc main():int { let p=Pair(40,2); return p.sum(); }",
    "42",
    {}
  ],
  [
    "contextual fieldwise",
    "define struct Pair { int x; int y; } with { constructor(int x,int y){self.x=x;self.y=y;} mtd int • sum(){return self.x+self.y;} } pub fnc main():int { let p=make Pair {y:2,x:40}; return p.sum(); }",
    "42",
    {}
  ],
  [
    "wrong type",
    "define struct Pair { int x; int y; } with { constructor(int x){self.x=x;self.y=true;} mtd int • sum(){return self.x+self.y;} } pub fnc main():int { let p=Pair(20); return p.sum(); }",
    "reject",
    {}
  ],
  [
    "read before init",
    "define struct Pair { int x; int y; } with { constructor(int x){self.y=self.x+2;self.x=x;} mtd int • sum(){return self.x+self.y;} } pub fnc main():int { let p=Pair(20); return p.sum(); }",
    "reject",
    {}
  ],
  [
    "duplicate",
    "define struct Pair { int x; int y; } with { constructor(int x){self.x=x;self.x=x+1;self.y=2;} mtd int • sum(){return self.x+self.y;} } pub fnc main():int { let p=Pair(20); return p.sum(); }",
    "reject",
    {}
  ],
  [
    "missing",
    "define struct Pair { int x; int y; } with { constructor(int x){self.x=x+1;} mtd int • sum(){return self.x+self.y;} } pub fnc main():int { let p=Pair(20); return p.sum(); }",
    "reject",
    {}
  ],
  [
    "missing in branch",
    "define struct Pair { int x; int y; } with { constructor(int x){self.x=x;if x==20 {self.y=22;}} mtd int • sum(){return self.x+self.y;} } pub fnc main():int { let p=Pair(20); return p.sum(); }",
    "reject",
    {}
  ],
  [
    "bad delegation",
    "define struct Pair { int x; int y; } with { constructor(){self.x=20;constructor(20);self.y=22;} constructor(int x){self.x=x;self.y=22;} mtd int • sum(){return self.x+self.y;} } pub fnc main():int { let p=Pair(); return p.sum(); }",
    "reject",
    {
      "constructorDelegation": true
    }
  ],
  [
    "no contextual bypass",
    "define struct Pair { int x; int y; } with { constructor(int x,int y){self.x=x;self.y=y+1;} mtd int • sum(){return self.x+self.y;} } pub fnc main():int { let p=make Pair {x:20,y:21}; return p.sum(); }",
    "reject",
    {}
  ],
  [
    "overflow",
    "define struct Pair { int x; int y; } with { constructor(int x){self.x=x;self.y=9223372036854775807+1;} mtd int • sum(){return self.x+self.y;} } pub fnc main():int { let p=Pair(20); return p.sum(); }",
    "overflow",
    {}
  ],
  [
    "bool literal",
    "define struct Flag { bool ready; int value; } with { constructor(){self.ready=true;self.value=42;} mtd int • get(){return self.value;} } pub fnc main():int {let f=Flag();return f.get();}",
    "42",
    {}
  ]
];
for(const [label,source,expected,options] of cases) test(label, async()=>{
  if(expected==='reject') {assert.throws(()=>compileAttachedStruct(source,options),/E_ATTACHED_STRUCT/);return;}
  const code=compileAttachedStruct(source,options);
  assert.equal(code,compileAttachedStruct(source,options));
  const guest=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
  if(expected==='overflow') assert.throws(()=>guest.main(),/E_OVERFLOW/);
  else assert.equal(guest.main(),BigInt(expected));
});

test('exhaustive scalar constructor write order and dependency oracle',async()=>{
  const fields=['a','b','c'];
  const permutations=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
  const source=body=>'define struct Triple { int a; int b; int c; } with { constructor(){'+body+'} mtd int • sum(){return self.a+self.b+self.c;} } pub fnc main():int {let t=Triple();return t.sum();}';
  let admitted=0,rejected=0;
  async function verify(body,expected){
    if(expected===null){
      assert.throws(()=>compileAttachedStruct(source(body)),/E_ATTACHED_STRUCT/,body);
      rejected++;return;
    }
    const code=compileAttachedStruct(source(body));
    const guest=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
    assert.equal(guest.main(),expected,body);
    admitted++;
  }
  for(const order of permutations)for(let mask=0;mask<64;mask++){
    let choices=mask,body='',values=new Map(),valid=true;
    for(const index of order){
      const choice=choices%4;choices=Math.floor(choices/4);
      const target=fields[index];
      if(choice===0){body+='self.'+target+'=1;';values.set(target,1n)}
      else{
        const from=fields[choice-1];body+='self.'+target+'=self.'+from+'+1;';
        if(!values.has(from))valid=false;
        else values.set(target,values.get(from)+1n);
      }
    }
    await verify(body,valid?[...values.values()].reduce((a,b)=>a+b,0n):null);
  }
  async function seq(list){
    const body=list.map(i=>'self.'+fields[i]+'=1;').join('');
    await verify(body,list.length===3&&new Set(list).size===3?3n:null);
    if(list.length<4)for(let i=0;i<3;i++)await seq([...list,i]);
  }
  await seq([]);
  assert.deepEqual({admitted,rejected},{admitted:42,rejected:463});
});

test('unused field initialization still executes checked arithmetic',async()=>{
  const source='define struct Pair { int a; int b; } with { constructor(int x) { self.a=x; self.b=self.a+9223372036854775807; } mtd int • first(){return self.a;} } pub fnc main():int {let p=Pair(42);return p.first();}';
  const run=async text=>{
    const code=compileAttachedStruct(text);
    const guest=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
    return guest.main();
  };
  await assert.rejects(run(source),/E_OVERFLOW/);
  assert.equal(await run(source.replace('9223372036854775807','1')),42n);
});
