import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {compileHostedStdinMatchV1 as compile} from '../src/hosted-stdin-match-v1.mjs';
import {runHostedStdinMatchV1 as run} from '../src/hosted-stdin-match-runner.mjs';
const fixture='pub suspends fnc main(): int using io, suspend { return match readch stdio.in over on Ok(Some(_)) -> 7, on Ok(None) -> 11, on Err(_) -> 14 end; }';
const url='data:text/javascript;base64,'+Buffer.from(compile(fixture)).toString('base64');
const runner=new URL('../src/hosted-stdin-match-runner.mjs',import.meta.url).href;
assert.equal(compile(fixture),compile(fixture.replace('stdio.in','process.stdin').replace('suspends','susp')));
for(const [bytes,code] of [[Buffer.from(''),11],[Buffer.from('\n'),7],[Buffer.from('😀\r\n'),7],[Buffer.from('x\r'),7],[Buffer.from([0,10]),7],[Buffer.from([255,10]),14],[Buffer.from('123456789\n'),14]]){
 const child=spawnSync(process.execPath,['--input-type=module','-e',
  'import {instantiate} from '+JSON.stringify(url)+';import {runHostedStdinMatchV1 as run} from '+JSON.stringify(runner)+';const r=await run(instantiate(),process.stdin,8,65536);if(!r.retirement.ok)throw Error("retirement");process.exitCode=r.exitCode;'],{input:bytes,timeout:5000});
 assert.ifError(child.error);assert.equal(child.status,code,child.stderr.toString());assert.equal(child.stdout.length,0);
}
for(const bad of [fixture.replace('suspends ',''),
 fixture.replace('using io, suspend ',''),
 fixture.replace('stdio.in','stdio.out'),fixture.replace('stdio.in','process.stdout'),
 fixture.replace('on Err(_) -> 14','on Ok(None) -> 14'),
 fixture.replace('Some(_)','Some(item)'),fixture.replace('-> 7','-> 256'),
 fixture+' pub fnc other():int{return 0;}'])assert.throws(()=>compile(bad));
const mod=await import(url);const g=mod.instantiate();assert.throws(()=>g.resume(0));assert.equal(g.begin(),1);assert.throws(()=>g.begin());assert.throws(()=>g.resume(3));assert.equal(g.resume(0),7);assert.throws(()=>g.resume(1));
let entered,release;const pending=new Promise(r=>entered=r),blocked=new Promise(r=>release=r);
const source={ [Symbol.asyncIterator](){return this;},async next(){entered();await blocked;return {done:false,value:Uint8Array.of(10)};},async return(){return {done:true};}};
let settled=false;const execution=run(mod.instantiate(),source,8,8).then(x=>{settled=true;return x;});
await pending;await new Promise(r=>setImmediate(r));assert.equal(settled,false);release();assert.deepEqual(await execution,{exitCode:7,outcome:'record',retirement:{ok:true}});
console.log('PASS compiled ESM checked stdin: actual OS pipes, terminal outcomes, negative grammar, single-turn phase and event-loop progress');
