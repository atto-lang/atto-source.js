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
  for(const text of ['@|${x+1}|','@|${foo()}|','@|${missing}|','@|${s}|','@|'+ 'a'.repeat(237)+'${x}|','@|'+ '${x}'.repeat(9)+'|'])
    assert.throws(()=>compileProgramV2(source.replace('@@Q|x=${x}, b=${b}, again=${x}Q|',text)),/error:/);
  const ir=compileToProgramIRV2(source);
  function find(n){if(!n||typeof n!=='object')return; if(n.kind==='pipeString')return n;for(const v of Object.values(n)){const p=find(v);if(p)return p;}}
  for(const mutation of [p=>p.holes[0].type='float',p=>p.holes[0].value={kind:'int',value:'1'},p=>p.segments[0]='a'.repeat(256),p=>p.holes[0].value.index=999]){
    const copy=JSON.parse(JSON.stringify(ir));mutation(find(copy));assert.throws(()=>compileProgramIRV2(copy));
  }
});
