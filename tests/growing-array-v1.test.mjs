import assert from 'node:assert/strict';
import {compileGrowingArrayV1 as compile} from '../src/growing-array-v1.mjs';
import {budgets,indices,histories,source,oracle,selfTest} from './growing-array-corpus-v1.mjs';
selfTest();
let calls=0,direct=0,rejected=0;
const grant={allowStdio:true};
const load=async s=>import('data:text/javascript;base64,'+Buffer.from(compile(s,grant)).toString('base64'));
const observed=fn=>{let stdout='';const status=fn(v=>{assert.equal(typeof v,'bigint');stdout+=v+'\n';});return {status,stdout};};
for(const fixture of histories()){
 const guest=await load(source(fixture));
 assert.deepEqual(observed(p=>guest.main(p)),oracle(fixture.ops,fixture.selected,248));direct++;
 for(const b of budgets)for(const i of indices)for(let n=0;n<2;n++){
  assert.deepEqual(observed(p=>guest.array_run(i,b,p)),oracle(fixture.ops,i,b));calls++;
 }
}
const good=source({selected:0n,ops:[['add',1n],['get',null]]});
for(const op of ['v.add(true);','let mut Array<int> alias=v;','v.set(0,true);','v.add(9223372036854775808);','v.add(-9223372036854775809);']){
 const bad=good.replace('v.add(1);',op);assert.throws(()=>compile(bad,grant),e=>e.code==='E_SEQUENCE_PROFILE');rejected++;
}
assert.throws(()=>compile(good),e=>e.code==='E_PERMISSION');
const g=await load(good);
assert.throws(()=>g.array_run(0,248,()=>{}),TypeError);
assert.throws(()=>g.array_run(1n<<63n,248,()=>{}),TypeError);
assert.throws(()=>g.array_run(0n,8.5,()=>{}),TypeError);
const fault=new Error('host callback fault');assert.throws(()=>g.main(()=>{throw fault;}),e=>e===fault);
assert.deepEqual(observed(p=>g.main(p)),{status:0,stdout:'1\n'});
let outer=[];assert.equal(g.main(v=>{outer.push(v);assert.deepEqual(observed(p=>g.main(p)),{status:0,stdout:'1\n'});}),0);assert.deepEqual(outer,[1n]);
assert.equal(calls,2112);assert.equal(direct,16);assert.equal(rejected,5);
console.log('JS_ARRAY_GUEST_PASS calls='+calls+' direct='+direct+' rejects='+rejected);
