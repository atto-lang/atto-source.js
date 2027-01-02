import test from 'node:test';
import assert from 'node:assert/strict';
import {lowerNativeMain,compileNativeMain,compileUntrusted,compile} from '../src/compiler.mjs';
import {compileNativeNodeMain,createNativeBudget,openNativeWorker} from '../src/native-host.node.mjs';

const source = 'import m from "native:math"; pub fnc main(): int { return m.maximum(-2, 42); }';
const grant = {profile:'regular',package:'math',symbol:'maximum',signature:'i64,i64->i64'};
test('typed lowering and runtime revocation',async () => {
  let calls = 0;
  const host = {...grant, invoke(...args) {
    calls++;
    assert.deepEqual(args,['math','maximum',-2n,42n]);
    return 42n;
  }};
  const program = compileNativeMain(source,host);
  assert.equal(calls,0);
  assert.equal(await program.main(),42n);
  host.profile = 'tenant';
  await assert.rejects(program.main(),/E_NATIVE_DENIED/);
  assert.equal(calls,1);
});
test('closed syntax and admission before host invocation', async () => {
  for (const delta of [{profile:'tenant'},{profile:null},{package:'other'},
                       {symbol:'other'},{signature:'i32'}])
    assert.throws(()=>compileNativeMain(source,{...grant,...delta}),/E_NATIVE_DENIED/);
  for (const bad of [source+' extra',source.replace('m.', 'z.'),source.replace('42','9223372036854775808'),
                     source.replace('-2','true'),source.replace('math','../math'),source.replace('42','42,1')])
    assert.throws(()=>compileNativeMain(bad,grant),/E_NATIVE_SOURCE/);
  for (const fn of [compile,compileUntrusted]) assert.throws(()=>fn(source));
  assert.throws(()=>compileNativeNodeMain(source,{profile:'tenant'}),/E_NATIVE_DENIED/);
  for (const value of [42,2n**63n])
    await assert.rejects(compileNativeMain(source,{...grant,invoke:()=>value}).main(),/E_NATIVE_RESULT/);
});

import {mkdtempSync,writeFileSync,rmSync,existsSync,readFileSync,chmodSync,mkdirSync,renameSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

test('bounded helper output, cancellation, timeout and admission', {skip:process.platform!=='linux'}, async t => {
  const store = mkdtempSync(join(tmpdir(),'native-limit-'));
  t.after(()=>rmSync(store,{recursive:true,force:true}));
  const helper = join(store,'helper');
  const pid = join(store,'pid');
  const script = text => writeFileSync(helper,'#!/bin/sh\n'+text+'\n',{mode:0o700});
  const compile = extra => compileNativeNodeMain(source,{...grant,mode:'standalone',
    helper,store,digest:'a'.repeat(64),...extra});
  for (const options of [{maxInFlight:0},{timeoutMs:Infinity},{signal:{}}])
    assert.throws(()=>compile(options),/E_NATIVE_LIMIT/);
  script('trap "" TERM; echo $$ > "$5/pid"; exec /bin/sleep 10');
  const controller = new AbortController();
  const program = compile({signal:controller.signal});
  const pending = program.main();
  for (let i=0;i<200 && !existsSync(pid);i++) await delay(5);
  assert.ok(existsSync(pid));
  await assert.rejects(program.main(),/E_NATIVE_BUSY/);
  controller.abort();
  await assert.rejects(pending,/E_NATIVE_CANCELLED/);
  assert.throws(()=>process.kill(Number(readFileSync(pid,'utf8')),0),{code:'ESRCH'});
  await assert.rejects(program.main(),/E_NATIVE_CANCELLED/);
  const limited = compile({timeoutMs:100});
  await assert.rejects(limited.main(),/E_NATIVE_TIMEOUT/);
  script('echo 42');
  assert.equal(await limited.main(),42n);
  script('echo 42; echo 7');
  await assert.rejects(compile().main(),/E_NATIVE_RESULT/);
  script('head -c 5000 /dev/zero >&2; echo 42');
  await assert.rejects(compile().main(),/E_NATIVE_OUTPUT_LIMIT/);
  script('echo private-detail >&2; exit 6');
  await assert.rejects(compile().main(),{message:'E_NATIVE_EXIT 6'});
});

test('AOT lowering needs a grant, preserves i64 and never invokes the host', () => {
  const plan = lowerNativeMain(source,{...grant,invoke(){assert.fail('host invoked');}});
  assert.ok(Object.isFrozen(plan));
  assert.deepEqual(plan,{package:'math',symbol:'maximum',signature:'i64,i64->i64',a:-2n,b:42n});
  assert.throws(()=>lowerNativeMain(source,{...grant,profile:'tenant'}), /E_NATIVE_DENIED/);
  assert.throws(()=>lowerNativeMain(source,{...grant,symbol:'other'}), /E_NATIVE_DENIED/);
});

test('only host-created budgets are admitted and close is permanent', async () => {
  for (const n of [0, -1, 65, Infinity, 1.5, undefined, '1'])
    assert.throws(()=>createNativeBudget(n),/E_NATIVE_LIMIT/);
  const budget = createNativeBudget(1);
  const config = {...grant,mode:'standalone',helper:'/unused',store:'/unused',digest:'a'.repeat(64),budget};
  for (const forged of [{...budget},null,1])
    assert.throws(()=>compileNativeNodeMain(source,{...config,budget:forged}),/E_NATIVE_LIMIT/);
  const module = compileNativeNodeMain(source,config);
  delete config.budget;
  await assert.rejects(module.main(),/E_NATIVE_DENIED/);
  config.budget = budget;
  await budget.close();
  await assert.rejects(module.main(),/E_NATIVE_CANCELLED/);
  await assert.rejects(compileNativeNodeMain(source,config).main(),/E_NATIVE_CANCELLED/);
});

test('a shared cap spans modules, returns capacity on failure and drains helpers', {
  skip:process.platform !== 'linux', timeout:15000
}, async t => {
  const store = mkdtempSync(join(tmpdir(),'native-budget-'));
  const budget = createNativeBudget(2);
  t.after(async () => {
    await budget.close();
    rmSync(store,{recursive:true,force:true});
  });
  const compile = (helper,extra) => compileNativeNodeMain(source,{
    ...grant,mode:'standalone',helper:join(store,helper),store,digest:'a'.repeat(64),budget,...extra
  });
  const script = (file,body) => writeFileSync(join(store,file),'#!/bin/sh\n'+body+'\n',{mode:0o700});
  for (const name of ['one','two'])
    script(name,'echo $$ > "$5/'+name+'.pid"; exec /bin/sleep 12');
  script('ok','echo 42');
  const local = new AbortController();
  const one = compile('one',{signal:local.signal});
  const two = compile('two');
  const other = compile('ok',{maxInFlight:64});
  const first = assert.rejects(one.main(),/E_NATIVE_CANCELLED/);
  await assert.rejects(one.main(),/E_NATIVE_BUSY/); // per-module cap still applied
  const second = assert.rejects(two.main(),/E_NATIVE_CANCELLED/);
  await assert.rejects(other.main(),/E_NATIVE_BUSY/);
  async function readPid(name) {
    const file = join(store,name+'.pid');
    for (let i=0;i<500;i++) {
      if (existsSync(file)) {
        const pid = Number(readFileSync(file,'utf8'));
        if (Number.isInteger(pid) && pid>0) return pid;
      }
      await delay(5);
    }
    assert.fail('helper failed to start');
  }
  const pid1 = await readPid('one'), pid2 = await readPid('two');
  local.abort();
  await assert.rejects(other.main(),/E_NATIVE_BUSY/); // aborted but not reaped
  await first;
  assert.throws(()=>process.kill(pid1,0),{code:'ESRCH'});
  process.kill(pid2,0); // local cancellation leaves the other module alive
  await assert.rejects(compile('missing').main(),{message:'E_NATIVE_SPAWN'});
  assert.equal(await other.main(),42n);
  const draining = budget.close();
  assert.equal(budget.close(),draining);
  await assert.rejects(other.main(),/E_NATIVE_CANCELLED/);
  await draining;
  assert.throws(()=>process.kill(pid2,0),{code:'ESRCH'});
  await second;
});

test('host workDir is private, stable, and pinned through spawn', {skip:process.platform !== 'linux'}, async t => {
  const store = mkdtempSync(join(tmpdir(),'native-work-'));
  t.after(()=>rmSync(store,{recursive:true,force:true}));
  const helper = join(store,'helper'), workDir = join(store,'db'), alias = join(store,'alias');
  mkdirSync(workDir,{mode:0o700});
  symlinkSync(store,alias);
  writeFileSync(helper,'#!/bin/sh\necho record >> records\necho 42\n',{mode:0o700});
  const config = {...grant,mode:'standalone',helper,store,digest:'a'.repeat(64),workDir};
  const compile = path => compileNativeNodeMain(source,{...config,workDir:path});
  for (const invalid of [null,'relative',helper,alias,join(alias,'db'),store+'/../db',store+'/./db'])
    assert.throws(()=>compile(invalid),/E_NATIVE_WORKDIR/);
  const cwd = process.cwd();
  const program = compileNativeNodeMain(source,config);
  assert.equal(await program.main(),42n);
  assert.equal(await program.main(),42n);
  assert.equal(process.cwd(),cwd);
  assert.equal(readFileSync(join(workDir,'records'),'utf8'),'record\nrecord\n');
  config.workDir = store;
  await assert.rejects(program.main(),/E_NATIVE_DENIED/);
  config.workDir = workDir;
  chmodSync(workDir,0o750);
  assert.throws(()=>compile(workDir),/E_NATIVE_WORKDIR/);
  await assert.rejects(program.main(),/E_NATIVE_WORKDIR/);
  chmodSync(workDir,0o700);
  renameSync(workDir,join(store,'old'));
  mkdirSync(workDir,{mode:0o700});
  await assert.rejects(program.main(),/E_NATIVE_WORKDIR/);
  assert.equal(existsSync(join(workDir,'records')),false);
});

const byteSource = 'import store from "native:archive"; pub fnc main(Bytes payload): int { return store.append_bytes_blocking(payload); }';
const byteGrant = {profile:'regular',package:'archive',symbol:'append_bytes_blocking',signature:'bytes->i64'};

test('byte imports use a distinct signature, exact parameter and immutable snapshot',async () => {
  assert.deepEqual(lowerNativeMain(byteSource,byteGrant),
    {package:'archive',symbol:'append_bytes_blocking',signature:'bytes->i64'});
  for (const delta of [{profile:'tenant'},{signature:grant.signature}])
    assert.throws(()=>lowerNativeMain(byteSource,{...byteGrant,...delta}),/E_NATIVE_DENIED/);
  for (const invalid of [byteSource.replace('(payload)','(other)'),byteSource.replace('Bytes','int'),
                         byteSource.replace('(payload)','(payload, 1)'),byteSource.replaceAll('payload','store')])
    assert.throws(()=>lowerNativeMain(invalid,byteGrant),/E_NATIVE_SOURCE/);
  assert.throws(()=>compileUntrusted(byteSource));
  const policy = {...byteGrant,async invoke(pkg,fn,bytes) {
    await delay(1);
    assert.equal(pkg,'archive');
    assert.equal(fn,'append_bytes_blocking');
    assert.deepEqual([...bytes],[0,255,128]);
    return 3n;
  }};
  const module = compileNativeMain(byteSource,policy);
  const payload = Buffer.from([99,0,255,128,1]).subarray(1,4);
  const pending = module.main(payload);
  payload.fill(1);
  assert.equal(await pending,3n);
  const detached = new Uint8Array(1);
  structuredClone(detached,{transfer:[detached.buffer]});
  const huge = new Uint8Array(16777217);
  Object.defineProperty(huge,'byteLength',{value:0});
  for (const args of [[],[new Uint8Array(),0],[new Int8Array(1)],[''],[huge],[detached],
                       [new Uint8Array(new SharedArrayBuffer(1))]])
    await assert.rejects(module.main(...args),/E_NATIVE_BYTES/);
  policy.profile = 'tenant';
  await assert.rejects(module.main(payload),/E_NATIVE_DENIED/);
});

test('binary stdin, exact EOF, early pipe closure and cancellation', {
  skip:process.platform !== 'linux', timeout:20000
}, async t => {
  const store = mkdtempSync(join(tmpdir(),'native-bytes-'));
  t.after(()=>rmSync(store,{recursive:true,force:true}));
  const helper = join(store,'helper');
  const script = body => writeFileSync(helper,'#!/bin/sh\nset -eu\n'+body+'\n',{mode:0o700});
  const compile = extra => compileNativeNodeMain(byteSource,{...byteGrant,mode:'standalone',
    helper,store,digest:'a'.repeat(64),...extra});
  script('test "$#" = 8; test "$6" = call-bytes; test "$7" = append_bytes_blocking; cat > "$5/bytes"; test "$(wc -c < "$5/bytes")" = "$8"; echo "$8"');
  const module = compile();
  const payload = Uint8Array.of(0,10,255,128,0);
  assert.equal(await module.main(payload),5n);
  assert.deepEqual(readFileSync(join(store,'bytes')),Buffer.from(payload));
  assert.equal(await module.main(new Uint8Array()),0n);
  const full = new Uint8Array(16777216);
  assert.equal(await module.main(full),16777216n);
  script('exec 0<&-; echo 1');
  await assert.rejects(module.main(full),/E_NATIVE_IO/);
  script('exec /bin/sleep 10');
  const controller = new AbortController();
  const pending = compile({signal:controller.signal}).main(full);
  controller.abort();
  await assert.rejects(pending,/E_NATIVE_CANCELLED/);
  await assert.rejects(compile({timeoutMs:100}).main(full),/E_NATIVE_TIMEOUT/);
  script('cat > /dev/null; echo 1');
  assert.equal(await module.main(Uint8Array.of(0)),1n);
});

test('owned byte worker handles, errors, cancellation and protocol boundaries', {
  skip:process.platform !== 'linux', timeout:30000
}, async t => {
  const workDir = mkdtempSync(join(tmpdir(),'native-worker-'));
  const manager = join(workDir,'manager');
  const budget = createNativeBudget(1);
  t.after(async()=>{await budget.close();rmSync(workDir,{recursive:true,force:true});});
  writeFileSync(manager,'#!'+process.execPath+'\n'+String.raw`
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    if (args.length!==11 || args[9]!=='serve-bytes' || args[10]!=='append_bytes_blocking' ||
        args[8]!==process.cwd() || args[2]!=='regular') process.exit(2);
    let count=0;
    function read(n) {
      const buf=Buffer.alloc(n);
      let at=0;
      while (at<n) {
        const bytes = fs.readSync(0,buf,at,n-at,null);
        if (!bytes) process.exit(at ? 3 : 0);
        at+=bytes;
      }
      return buf;
    }
    while (true) {
      const n = read(4).readUInt32LE();
      if (n>16777216) process.exit(4);
      const bytes = read(n);
      count++;
      switch(bytes[0]) {
        case 1: fs.writeSync(1,'6 0\n'); break;
        case 2: process.exit(8);
        case 3: fs.writeSync(1,'0 1\n0 2\n'); break;
        case 4: fs.writeSync(1,'0 9223372036854775808\n'); break;
        case 5: for(;;) {}
        case 6: fs.writeSync(1,'0 '); fs.writeSync(1,'-9223372036854775808\n'); break;
        default: fs.writeSync(1,'0 '+(n+count+(bytes[0]??0))+'\n');
      }
    }
  `,{mode:0o700});
  const cfg = {...byteGrant,mode:'project',workDir,store:workDir,helper:manager,
    manifest:join(workDir,'manifest'),digest:'a'.repeat(64),manager,budget};
  const open = extra=>openNativeWorker({...cfg,...extra});
  for (const delta of [{profile:'tenant'},{mode:'standalone'},{signature:grant.signature}])
    await assert.rejects(open(delta),/E_NATIVE_DENIED/);
  await assert.rejects(open({manager:join(workDir,'missing')}),/E_NATIVE_SPAWN/);
  const h = await open();
  await assert.rejects(open(),/E_NATIVE_BUSY/);
  assert.throws(()=>structuredClone(h));
  await assert.rejects(({...h}).call(Uint8Array.of(0)),/E_NATIVE_CLOSED/);
  await assert.rejects(h.call(new Uint8Array(16777217)),/E_NATIVE_BYTES/);
  await assert.rejects(h.call(new Uint8Array(new SharedArrayBuffer(1))),/E_NATIVE_BYTES/);
  const view=Uint8Array.of(200,0,255);
  const first=h.call(view);
  view.fill(0);
  await assert.rejects(h.call(view),/E_NATIVE_BUSY/);
  assert.equal(await first,204n);
  assert.equal(await h.call(new Uint8Array()),2n);
  await assert.rejects(h.call(Uint8Array.of(1)),/E_NATIVE_CALL/);
  assert.equal(await h.call(Uint8Array.of(6)),-9223372036854775808n);
  const last = h.call(new Uint8Array(16777216));
  const done = h.close();
  await assert.rejects(h.call(view),/E_NATIVE_CLOSED/);
  assert.equal(await last,16777221n);
  await done;
  await h.close();
  assert.deepEqual(await h.closed,{ok:true,code:0,signal:null,error:null});
  for (const [byte,error] of [[2,'E_NATIVE_EXIT'],[3,'E_NATIVE_PROTOCOL'],
      [4,'E_NATIVE_PROTOCOL'],[5,'E_NATIVE_TIMEOUT']]) {
    const worker = await open(byte===5?{timeoutMs:150}:{});
    await assert.rejects(worker.call(Uint8Array.of(byte)),{message:error});
    assert.equal((await worker.closed).error,error);
    await assert.rejects(worker.call(view),/E_NATIVE_CLOSED/);
    await assert.rejects(worker.close(),{message:error});
  }
  const changed={...cfg};
  const revoked=await openNativeWorker(changed);
  changed.profile='tenant';
  await assert.rejects(revoked.call(view),/E_NATIVE_DENIED/);
  assert.equal((await revoked.closed).error,'E_NATIVE_DENIED');
  const controller=new AbortController();
  const worker=await open({signal:controller.signal});
  const stopped=assert.rejects(worker.call(Uint8Array.of(5)),/E_NATIVE_CANCELLED/);
  controller.abort();
  await stopped;
  const idle=await open();
  await budget.close();
  assert.equal((await idle.closed).error,'E_NATIVE_CANCELLED');
});
