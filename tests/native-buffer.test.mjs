import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {existsSync,mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {compileNativeMain, compileUntrusted} from '../src/compiler.mjs';
import {compileNativeNodeMain,createNativeBudget} from '../src/native-host.node.mjs';

const source = 'import codec from "native:reverse"; pub fnc main(Bytes payload): Bytes { return codec.reverse_blocking(payload); }';
const grant = {profile:'regular',package:'reverse',symbol:'reverse_blocking',signature:'bytes->bytes'};

test('byte results are copied and checked independently from input',async () => {
  let result = Uint8Array.of(1,2);
  const policy = {...grant,invoke:()=>result};
  const program = compileNativeMain(source,policy);
  const copy = await program.main(result);
  result.fill(0);
  assert.deepEqual(copy,Uint8Array.of(1,2));
  for (result of [0n, new Uint8Array(1048577), new Uint8Array(new SharedArrayBuffer(1))])
    await assert.rejects(program.main(new Uint8Array()),/E_NATIVE_BYTES/);
  policy.profile = 'tenant';
  await assert.rejects(program.main(copy),/E_NATIVE_DENIED/);
  assert.throws(()=>compileUntrusted(source));
  for (const change of [{profile:'tenant'},{signature:'bytes->i64'},{symbol:'copy'},{package:'other'}])
    assert.throws(()=>compileNativeMain(source,{...grant,...change}),/E_NATIVE_DENIED/);
  assert.throws(()=>compileNativeMain(source.replace('Bytes payload',''),grant),/E_NATIVE_SOURCE/);
});

test('reject invalid helper responses and incomplete project grants',async t=>{
  const store=mkdtempSync(join(tmpdir(),'atto-frame-'));
  t.after(()=>rmSync(store,{recursive:true,force:true}));
  const helper=join(store,'helper');
  const config={...grant,mode:'standalone',store,helper,digest:'0'.repeat(64)};
  assert.throws(()=>compileNativeNodeMain(source,{...config,mode:'project',manager:helper,manifest:helper}),/E_NATIVE_MODE/);
  assert.throws(()=>compileNativeNodeMain(source,{...config,nativeLock:helper}),/E_NATIVE_MODE/);
  assert.throws(()=>compileNativeNodeMain(source,{...config,mode:'project',manager:helper,manifest:helper,nativeLock:'relative'}),/E_NATIVE_MODE/);
  const project={...config,mode:'project',manager:helper,manifest:helper,nativeLock:helper};
  const compiled=compileNativeNodeMain(source,project);
  project.nativeLock=join(store,'different');
  await assert.rejects(compiled.main(new Uint8Array()),/E_NATIVE_DENIED/);
  for (const bytes of ['','000000','02000000ff','0000000000']) {
    writeFileSync(helper,'#!'+process.execPath+'\nprocess.stdin.resume();process.stdin.on("end",()=>process.stdout.write(Buffer.from("'+bytes+'","hex")));\n',{mode:0o700});
    await assert.rejects(compileNativeNodeMain(source,config).main(new Uint8Array()),/E_NATIVE_RESULT/);
  }
});

if (process.env.ATTO_BUFFER_ABI) test('pinned C module round trips exact binary frames',async t=>{
  const build=resolve(process.env.ATTO_BUFFER_ABI,'build');
  const helper=join(build,'pinned'), image=join(build,'reverse.so');
  const digest=createHash('sha256').update(readFileSync(image)).digest('hex');
  const store=mkdtempSync(join(tmpdir(),'atto-reverse-'));
  t.after(()=>rmSync(store,{recursive:true,force:true}));
  execFileSync(helper,['regular','reverse','reverse',digest,store,'install',image]);
  const config={...grant,mode:'standalone',helper,store,digest};
  const program=compileNativeNodeMain(source,config);
  for (const size of [0,3,1048576]) {
    const input=Uint8Array.from({length:size},(_,i)=>255-i);
    const expected=input.slice().reverse();
    const call=program.main(input);
    input.fill(0);
    assert.deepEqual(await call,expected);
  }
  await assert.rejects(program.main(new Uint8Array(1048577)),/E_NATIVE_EXIT/);
  config.profile='tenant';
  await assert.rejects(program.main(new Uint8Array()),/E_NATIVE_DENIED/);
});

test('one project permit spans cancellation until the child is reaped',
  {skip:process.platform!=='linux',timeout:10000},async t=>{
    const store=mkdtempSync(join(tmpdir(),'atto-budget-'));
    t.after(()=>rmSync(store,{recursive:true,force:true}));
    const manager=join(store,'manager'), marker=join(store,'pid');
    writeFileSync(manager,'#!/bin/sh\necho $$ > pid\nexec /bin/sleep 30\n',{mode:0o700});
    const budget=createNativeBudget(1);
    t.after(()=>budget.close());
    const config={...grant,mode:'project',manager,helper:manager,manifest:manager,
      nativeLock:manager,store,workDir:store,budget,digest:'0'.repeat(64)};
    const first=compileNativeNodeMain(source,config), second=compileNativeNodeMain(source,config);
    const pending=first.main(new Uint8Array());
    const cancelled=assert.rejects(pending,/E_NATIVE_CANCELLED/);
    await assert.rejects(second.main(new Uint8Array()),/E_NATIVE_BUSY/);
    for (let i=0;i<200 && !existsSync(marker);i++)
      await new Promise(resolve=>setTimeout(resolve,10));
    const pid=Number(readFileSync(marker,'utf8'));
    assert(Number.isInteger(pid) && pid>0);
    const stopped=budget.close();
    await Promise.all([stopped,cancelled]);
    assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
    await assert.rejects(first.main(new Uint8Array()),/E_NATIVE_CANCELLED/);
  });
