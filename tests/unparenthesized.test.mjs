import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2 as compile} from '../src/program-v2.mjs';
const build=body=>compile('fnc combine(int a,int b):int{return a*10+b;} pub fnc main():int{'+body+'}');
test('bare calls consume complete arguments until their own boundary',async()=>{
  for(const [code,control] of [
    ['return combine 4,2;','return combine(4,2);'],
    ['return combine\n4,\n2;','return combine(4,2);'],
    ['return combine /* ; */ 4,2;','return combine(4,2);'],
    ['const x=combine 4,2;return x;','const x=combine(4,2);return x;'],
    ['return (combine 4,1)+1;','return combine(4,1)+1;'],
    ['return combine 4,(combine 0,2);','return combine(4,combine(0,2));'],
    ['return combine.call\n4,\n2;','return combine(4,2);'],
    ['const x=40;return x + 2;','const x=40;return x+2;'],
  ]){
    const output=build(code);
    assert.equal(output,build(control),code);
    const guest=await import('data:text/javascript,'+encodeURIComponent(output));
    assert.equal(guest.main(),42n);
  }
});
test('bare calls cannot claim missing boundaries or ambiguous nested arguments',()=>{
  for(const body of ['return combine 4,2','return combine 4,2 /* ; */','return combine 4,,2;',
    'return combine 4,2\nreturn 0;','return combine combine 0,4,2;',
    'return combine(combine 0,4,2);'])assert.throws(()=>build(body),{name:'ProgramCompileError'});
});
test('a nominal method named call keeps ordinary receiver resolution',async()=>{
  for(const name of ['call','add']){
    const source=arg=>'define class Counter as pub mtd '+name+
      '(int n):int{return n+1;} end pub fnc main():int{const c=new Counter();return c.'+name+arg+';}';
    assert.equal(compile(source(' n: 41')),compile(source('(n: 41)')));
    const output=compile(source(' 41'));
    assert.equal(output,compile(source('(41)')));
    const module=await import('data:text/javascript,'+encodeURIComponent(output));
    assert.equal(module.main(),42n);
  }
});
test('fresh let receiver resolves a nominal call and rejects reassignment and escape',async()=>{
  const program=body=>compile('define class Counter as pub mtd call(int n):int{return n+1;} end pub fnc main():int{let c=new Counter();'+body+'}');
  const out=program('return c.call 41;');
  assert.equal(out,program('return c.call(41);'));
  const guest=await import('data:text/javascript,'+encodeURIComponent(out));
  assert.equal(guest.main(),42n);
  assert.throws(()=>program('return c;'));
  assert.throws(()=>program('set c <- new Counter();return c.call 41;'));
});

test('line labels, equals labels and puns preserve the checked call',async()=>{
  const prefix='fnc connect(string host,int port):int{if(host=="api.com"){return port;}return 0;} '+
    'pub fnc main():int{val host="api.com";val port=443;return ';
  for(const [first,second] of [
    ['host: "api.com"','port: 443'],['host="api.com"','port=443'],
    [':host','port=443'],[':port',':host']
  ]){
    const output=compile(prefix+'connect '+first+' '+second+'\n}');
    assert.equal(output,compile(prefix+'connect('+first+','+second+');}'));
    const guest=await import('data:text/javascript,'+encodeURIComponent(output));
    assert.equal(guest.main(),443n);
  }
  assert.equal(build('val x=combine b=2 a: 4\nreturn x;'),build('val x=combine(b=2,a:4);return x;'));
  assert.equal(build('return (combine a: 4 b=2)+1;'),build('return combine(a:4,b=2)+1;'));
  for(const bad of ['a:4:b;',':a, :b\n','a:4 b:2','a:4 a=2;', 'a=4 b==2;', 'a:4\nb:2;'])
    assert.throws(()=>build('val a=4;val b=2;return combine '+bad),bad);
});

test('one leading literal or aligned named arguments use the same checked call',()=>{
  assert.equal(build('val b=2;return combine 4 :b\n'),build('val b=2;return combine(4,:b);'));
  assert.equal(build('return combine\n  b=2\n  a: 4\n'),build('return combine(b=2,a:4);'));
  for(const bad of ['combine\nb=2\na: 4','combine\n  b=2\n   a: 4','combine 4 2'])
    assert.throws(()=>build('return '+bad+'\n'));
});

test('literal defaults fill only omitted slots after named binding',async()=>{
  const source=call=>'fnc combine(int a? = 4, int b):int{return a*10+b;} pub fnc main():int{return combine'+call+'\n}';
  for(const call of [' b=2',' b: 2','(b=2);']){
    const output=compile(source(call));
    const guest=await import('data:text/javascript,'+encodeURIComponent(output));
    assert.equal(guest.main(),42n);
  }
  assert.throws(()=>compile(source(' a: 4')),/missing argument/);
  assert.throws(()=>compile(source(' invalid=2')),/unknown named argument/);
});
