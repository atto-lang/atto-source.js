import test from 'node:test';
import assert from 'node:assert/strict';
import {projectBody} from '../src/index-scalar-body-v1.mjs';
import {indexFactsV1} from '../src/index-facts-v1.node.mjs';
import {compileAttoScalarV1} from '../src/program-v2.mjs';
test('local metadata identifier must be complete, not a line-prefix match',()=>{
  const body={kind:'local',slot:0,init:{kind:'int',value:42},body:{kind:'capture',slot:0}};
  for(const name of ['x\n','x\r','x\u2028','x\u2029','x!','x'.repeat(129),'']){
    assert.equal(projectBody({name:'main',params:[],body},[],new Map([[0,{name,mutable:false}]])),null,name);
  }
  for(const name of ['x','_','x'.repeat(128)])assert.ok(projectBody({name:'main',params:[],body},[],new Map([[0,{name,mutable:false}]])));
});
test('actual checked body and emitted guest preserve ordered repeated argument occurrences',async()=>{
  const atoms=['x','y','1'];
  const exprs=atoms.flatMap(a=>atoms.map(b=>[a,b]));
  let cases=0;
  for(const [a,b] of exprs)for(const [c,d] of exprs){
    const source='fnc sub(int a,int b):int{return a-b;} fnc relay(int x,int y):int{return sub('+a+'+'+b+','+c+'+'+d+');} fnc main():int{return relay(3,8);}';
    const ordinary=compileAttoScalarV1(source);
    const rows=indexFactsV1(source,'logical').trimEnd().split('\n').map(JSON.parse);
    const refs=[a,b,c,d].filter(v=>v!=='1').map(v=>'relay/2#'+v+'@0');
    const read=(x,y)=>[...new Set([x,y].filter(v=>v!=='1').map(v=>'relay/2#'+v+'@0'))];
    assert.deepEqual(rows.filter(r=>r.fn==='relay/2'&&r.kind==='ref').map(r=>r.binding),refs);
    const calls=rows.filter(r=>r.fn==='relay/2'&&r.kind==='call');
    assert.equal(calls.length,1);
    assert.deepEqual(calls[0].args,[{reads:read(a,b),direct:false},{reads:read(c,d),direct:false}]);
    assert.deepEqual(rows.filter(r=>r.fn==='relay/2'&&r.kind==='flow').map(r=>[r.dst,r.src,r.rel]),
      [...read(a,b).map(v=>['sub/2#param0',v,'PASSED_DERIVED']),
       ...read(c,d).map(v=>['sub/2#param1',v,'PASSED_DERIVED']),['relay/2#return','sub/2#return','RETURNED_FROM']]);
    assert.equal(compileAttoScalarV1(source),ordinary);
    // Private main is supported by the declaration profile; actual public
    // guest execution is separately checked via the same checked scalar lane.
    const guest=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(compileAttoScalarV1(source.replace('fnc main','pub fnc main'))));
    const val={x:3n,y:8n,'1':1n};
    assert.equal(guest.main(),val[a]+val[b]-val[c]-val[d]);cases++;
  }
  assert.equal(cases,81);
  console.log('JS_BODY_ORDER_REFINEMENT cases='+cases);
});
