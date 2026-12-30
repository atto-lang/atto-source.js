import test from 'node:test';
import assert from 'node:assert/strict';
import {SelectableI64Channel as C} from '../src/selectable-i64-channel.mjs';
import {createRequiredOperationScope as scope} from '../src/required-operation-scope-v1.mjs';
import {startRequiredI64Pump as start} from '../src/required-i64-pump-v1.mjs';
import {compileNbBangTokens as compile} from '../src/nb-bang-profile-core.mjs';
import {writeFile,unlink} from 'node:fs/promises';
function tokens(source){const t=[];for(const m of source.matchAll(/[A-Za-z_][A-Za-z_0-9]*|\d+|\S/g)){const value=m[0],before=source.slice(0,m.index);t.push({kind:/^\d/.test(value)?'int':/^[A-Za-z_]/.test(value)?'id':'sym',value,line:before.split('\n').length,col:m.index-before.lastIndexOf('\n')});}t.push({kind:'eof',value:'<eof>',line:1,col:source.length+1});return t;}
const ch='const Channel<int> a = Channel.new<int>(2); const Channel<int> b = Channel.new<int>(1); ';
let serial=0;
async function run(body){const file=new URL('../src/.nb-pump-join-'+process.pid+'-'+serial+++'.mjs',import.meta.url);const code=compile(tokens('pub suspends fnc main(): int { '+ch+body+' }'));await writeFile(file,code,{flag:'wx'});try{return await (await import(file.href)).main();}finally{await unlink(file);}}
test('completion-only pump join yields no payload and drains before observation',async()=>{
  const s=scope(),a=new C(1),b=new C(1);a.tryWrite(42n);a.close();const p=start(s,a,b,1,'join');
  try{assert.deepEqual(await p.completion,{kind:'ok'});assert.equal(p.retired,true);assert.equal(s.pending,0);assert.equal(b.tryRead().value,42n);assert.equal(b.closed,false);assert.equal((await s.seal()).failures,0);}finally{p.cancel();}
});
test('discard has no completion promise; joined fault is observable',async()=>{
  const s=scope(),a=new C(1),b=new C(1);const p=start(s,a,b);assert.equal(Object.hasOwn(p,'completion'),false);p.cancel();b.close();const q=start(s,a,b,1,'join');
  try{const r=await q.completion;assert.equal(r.kind,'fault');assert.equal(r.error.message,'E_PUMP_DESTINATION_CLOSED');assert.equal(q.retired,true);assert.equal((await s.seal()).firstFailure,r.error);}finally{q.cancel();}
});
test('reentrant cancellation retains committed prefix and waits until turn retires',async()=>{
  const s=scope(),a=new C(2),b=new C(2);a.tryWrite(11n);a.tryWrite(42n);let p,seen=false;
  const sub=b.subscribeReadable(()=>{seen=true;s.requestCancel();assert.equal(p.retired,false);assert.equal(s.drained,false);});p=start(s,a,b,16,'join');
  try{assert.deepEqual(await p.completion,{kind:'cancelled'});assert.equal(seen,true);assert.equal(p.retired,true);assert.equal(b.tryRead().value,11n);assert.equal(a.tryRead().value,42n);assert.equal(s.drained,true);}finally{p.cancel();sub.close();}
});
test('invalid disposition rejects before scope admission',()=>{const s=scope();assert.throws(()=>start(s,new C(1),new C(1),1,'value'),RangeError);assert.equal(s.pending,0);});
test('actual generated ESM supports captured Future<void> and standalone await',async()=>{
  assert.equal(await run('const Future<void> f = nb! (a >> b); await (nb! writech a, 42); a.close(); await f; return await (nb! readch b);'),42n);
  assert.equal(await run('await (nb! writech a, 42); a.close(); await (nb! (b << a)); return await (nb! readch b);'),42n);
});
