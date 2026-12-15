import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createRequiredOperationScope as scope} from '../src/required-operation-scope-v1.mjs';
import {finishRequiredRoot as finish} from '../src/required-root-shutdown.node.mjs';
import {SelectableI64Channel as C} from '../src/selectable-i64-channel.mjs';
import {startRequiredI64Read as read} from '../src/required-i64-operation-v1.mjs';
const outputs=()=>({shutdown(code){return {exitCode:code};},quiescence:Promise.resolve({ok:true})});

test('real child stays alive until unref abort cancels a permanently empty channel',()=>{
  const child=spawnSync(process.execPath,['--input-type=module','-e',`
    import {createRequiredOperationScope as scope} from './src/required-operation-scope-v1.mjs';
    import {finishRequiredRoot as finish} from './src/required-root-shutdown.node.mjs';
    import {SelectableI64Channel as C} from './src/selectable-i64-channel.mjs';
    import {startRequiredI64Read as read} from './src/required-i64-operation-v1.mjs';
    const s=scope(),c=new C(1),p=read(s,c,'discard'),a=new AbortController();
    setTimeout(()=>a.abort(),30).unref();
    const result=await finish(s,{shutdown(code){if(!p.retired||c.pendingReaders)throw Error('early shutdown');return {exitCode:code};},quiescence:Promise.resolve({ok:true})},0,5000,a.signal);
    console.log(result.output.exitCode,p.outcome,s.pending);
  `],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:3000});
  assert.equal(child.error,undefined);assert.equal(child.status,0,child.stderr);assert.equal(child.stdout.trim(),'1 cancelled 0');
});
test('pre-aborted signal cancels admitted work and preserves explicit exit code',async()=>{
  const s=scope(),c=new C(1),p=read(s,c,'join'),a=new AbortController();a.abort();
  const result=await finish(s,outputs(),7,5000,a.signal);
  assert.deepEqual(await p.completion,{kind:'cancelled'});assert.equal(result.output.exitCode,7);assert.equal(s.drained,true);
});
test('abort cannot fabricate retirement for an unregistered lease',async()=>{
  const s=scope(),l=s.admit(),a=new AbortController();let done=false;
  const result=finish(s,outputs(),0,5000,a.signal).then(x=>{done=true;return x;});
  a.abort();await Promise.resolve();assert.equal(done,false);assert.equal(s.pending,1);
  l.settle('cancelled');l.retire();assert.equal((await result).output.exitCode,1);
});
test('signal after required drain cannot change successful output shutdown',async()=>{
  const s=scope(),a=new AbortController();let release,entered;
  const started=new Promise(r=>entered=r),blocked=new Promise(r=>release=r);
  const result=finish(s,{async shutdown(code){entered();await blocked;return {exitCode:code};},quiescence:Promise.resolve({ok:true})},0,5000,a.signal);
  await started;a.abort();release();assert.equal((await result).output.exitCode,0);assert.equal(s.cancelled,false);
});
test('invalid cancellation input is rejected before sealing',async()=>{
  const s=scope();await assert.rejects(finish(s,outputs(),0,5000,{}),TypeError);assert.equal(s.sealed,false);
});
