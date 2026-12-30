import test from 'node:test';
import assert from 'node:assert/strict';
import {compileAttachedStruct} from '../src/attached-struct-v1.mjs';

const input=(body,args='10,20,true',main='return p.sum();')=>
  'define struct Point { int x; int y; } with { constructor(int x,int y,bool flag){'+body+'} mtd sum():int{return self.x+self.y;} } pub fnc main():int { let p=Point('+args+'); '+main+' }';
const run=async source=>{
  const code=compileAttachedStruct(source);
  assert.equal(compileAttachedStruct(source),code);
  const guest=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
  assert.equal(typeof guest.main,'function');
  return guest.main();
};
test('constructor equal branch join executes selected path and supports initialized self reads',async()=>{
  const body='self.x=x; if flag { self.y=y; } else { self.y=0-y; }';
  assert.equal(await run(input(body)),30n);
  assert.equal(await run(input(body,'40,-2,false')),42n);
  assert.equal(await run(input('self.x=x; if self.x>0 { self.y=self.x+y; } else { self.y=y; }','20,2,true')),42n);
  assert.equal(await run(input('self.x=x; if flag { if y>0 { self.y=y; } else {self.y=0-y;} } else { self.y=y; }')),30n);
  const trap='self.x=x; if flag { self.y=y; } else {self.y=9223372036854775807+1;}';
  assert.equal(await run(input(trap)),30n);
  await assert.rejects(run(input(trap,'10,20,false')),/E_OVERFLOW/);
});
test('constructor branch errors deny before emission',()=>{
  for(const body of [
    'if flag { self.x=x; } else {self.y=y;} self.x=x;self.y=y;',
    'if flag {self.x=x;} self.x=x;self.y=y;',
    'self.x=x; if flag {self.y=y;} else {}',
    'if flag {self.x=self.y;self.y=y;} else {self.x=x;self.y=y;}',
    'self.x=x; if x {self.y=y;} else {self.y=y;}',
    'self.x=x; if flag {self.y=true;} else {self.y=y;}',
    'self.x=x; if flag {self.x=x;self.y=y;} else {self.y=y;}',
    'self.x=x; if flag {} else {}'
  ])assert.throws(()=>compileAttachedStruct(input(body)),/E_ATTACHED_STRUCT/,body);
  const good=input('self.x=x; if flag {self.y=y;} else {self.y=y;}');
  assert.throws(()=>compileAttachedStruct(good.replace('Point(10,20,true)','make Point {x:10,y:20}')),/contextual braces unavailable/);
  const deep='self.x=x; '+'if flag {'.repeat(16)+'self.y=y;'+'}else{self.y=y;}'.repeat(16);
  assert.throws(()=>compileAttachedStruct(input(deep)),/constructor branch depth/);
});
test('all two-field branch write patterns agree with concrete paths and equal-join policy',async()=>{
  const fields=['x','y'];
  const writes=mask=>fields.filter((_,i)=>mask&(1<<i)).map(n=>'self.'+n+'='+n+';').join('');
  const apply=(set,mask)=>{
    const result=new Set(set);
    for(const [i,n] of fields.entries())if(mask&(1<<i)){
      if(result.has(n))return null;
      result.add(n);
    }
    return result;
  };
  let accepted=0,rejected=0,executions=0;
  for(let prefix=0;prefix<4;prefix++)for(let left=0;left<4;left++)for(let right=0;right<4;right++)for(let tail=0;tail<4;tail++){
    const entry=apply([],prefix),a=apply(entry,left),b=apply(entry,right);
    const equal=a&&b&&a.size===b.size&&[...a].every(n=>b.has(n));
    const final=equal?apply(a,tail):null,ok=final?.size===2;
    const body=writes(prefix)+'if flag {'+writes(left)+'}else{'+writes(right)+'}'+writes(tail);
    if(ok){
      for(const flag of ['true','false']){assert.equal(await run(input(body,'10,20,'+flag)),30n);executions++;}
      accepted++;
    }else{assert.throws(()=>compileAttachedStruct(input(body)),/E_ATTACHED_STRUCT/,body);rejected++;}
  }
  assert.deepEqual({accepted,rejected,executions},{accepted:9,rejected:247,executions:18});
});
