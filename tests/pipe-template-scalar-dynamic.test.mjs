import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const source='pub fnc main(int x,bool b):int { val string s=@@Q|x=${x}, b=${b}, again=${x}Q|; return s == "x=-42, b=true, again=-42" ? 42 : 17; }';
test('real runtime scalar pipe interpolation and serialized IR',async()=>{
  const ir=compileToProgramIRV2(source),esm=compileProgramV2(source);
  assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(ir))),esm);
  const guest=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
  assert.equal(guest.main(-42n,true),42n);assert.equal(guest.main(7n,true),17n);assert.equal(guest.main(-42n,false),17n);
  const local=source.replace('val string s=', 'val int y = x; val string s=').replace('x=${x}', 'x=${y}');
  const g=await import('data:text/javascript;base64,'+Buffer.from(compileProgramV2(local)).toString('base64'));assert.equal(g.main(-42n,true),42n);
});
test('reject unsupported holes and IR tampering',()=>{
  for(const text of ['@|${x*1}|','@|${foo()}|','@|${missing}|','@|${s}|','@|'+ 'a'.repeat(237)+'${x}|','@|'+ '${x}'.repeat(9)+'|'])
    assert.throws(()=>compileProgramV2(source.replace('@@Q|x=${x}, b=${b}, again=${x}Q|',text)),/error:/);
  const ir=compileToProgramIRV2(source);
  function find(n){if(!n||typeof n!=='object')return; if(n.kind==='pipeString')return n;for(const v of Object.values(n)){const p=find(v);if(p)return p;}}
  for(const mutation of [p=>p.holes[0].type='float',p=>p.holes[0].value={kind:'int',value:'1'},p=>p.segments[0]='a'.repeat(256),p=>p.holes[0].value.index=999]){
    const copy=JSON.parse(JSON.stringify(ir));mutation(find(copy));assert.throws(()=>compileProgramIRV2(copy));
  }
});

test('checked i64 arithmetic pipe expressions use existing scalar checked IR',async()=>{
  const make=(hole,expected)=>'pub fnc main(int x,bool b):int { val string s=@@Q|v=${'+hole+'}, b=${b}Q|; return s == '+JSON.stringify(expected)+' ? 42 : 17; }';
  const load=async source=>{
    const ir=compileToProgramIRV2(source),code=compileProgramV2(source);
    assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(ir))),code);
    return import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
  };
  const min=-(1n<<63n),max=(1n<<63n)-1n;
  let count=0;
  for(const [x,op,k] of [[40n,'+',2n],[0n,'-',1n],[min,'+',0n],[max,'-',0n],[max,'-',max],[min,'+',max],[-1n,'+',1n]]){
    const value=op==='+'?x+k:x-k;
    const m=await load(make('x '+op+' '+k,'v='+value+', b=true'));
    assert.equal(m.main(x,true),42n);assert.equal(m.main(x,false),17n);count+=2;
  }
  for(const [hole,x] of [['x + 1',max],['x - 1',min]]){
    const m=await load(make(hole,'not reached'));
    assert.throws(()=>m.main(x,true));count++;
  }
  for(const hole of ['b+1','x+9223372036854775808','x+01','x+1+2','x- -1','x*2','x+foo()','x+1.0','missing+1']){
    assert.throws(()=>compileProgramV2(make(hole,'not reached')),/error:/);count++;
  }
  const find=n=>{if(!n||typeof n!=='object')return;if(n.kind==='pipeString')return n;for(const v of Object.values(n)){const p=find(v);if(p)return p;}};
  for(const mutate of [
    p=>p.holes[0].value.op='*',
    p=>p.holes[0].value.right={kind:'int',value:'-1'},
    p=>p.holes[0].value.left={kind:'int',value:'1'},
    p=>p.holes[0].value.right={kind:'param',index:0},
    p=>p.holes[0].value.left={kind:'param',index:1}
  ]){
    const ir=JSON.parse(JSON.stringify(compileToProgramIRV2(make('x+1','v=1, b=true'))));
    mutate(find(ir));assert.throws(()=>compileProgramIRV2(ir),/error:/);count++;
  }
  console.log('PIPE_CHECKED_EXPRESSION_PASS cases='+count);
});
