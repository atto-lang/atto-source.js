import {compileNativeNodeMain} from '../src/native-host.node.mjs';
import {mkdtempSync,writeFileSync,existsSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
const root=mkdtempSync(join(tmpdir(),'cancel-'));
try {
  const manifest=join(root,'.atto.pkg.toml'), helper=join(root,'helper'), digest='a'.repeat(64);
  const source='import m from "native:math"; pub fnc main(): int { return m.maximum(42, 6); }';
  writeFileSync(join(root,'main.atto'),source);
  writeFileSync(manifest,'schema_version="1"\n[project]\nroot="."\nname="app"\nversion="1"\n[entrypoints]\nmain="main.atto"\n[native]\nmath="'+digest+'"\n');
  writeFileSync(helper,'#!/bin/sh\ntrap "" TERM\necho $$ > "$5/pid"\nexec /bin/sleep 30\n',{mode:0o700});
  const controller=new AbortController();
  const program=compileNativeNodeMain(source,{profile:'regular',package:'math',symbol:'maximum',signature:'i64,i64->i64',digest,manifest,helper,manager:resolve(process.argv[2]),mode:'project',signal:controller.signal,store:root});
  const pending=program.main();
  for(let i=0;i<200 && !existsSync(join(root,'pid'));i++)await delay(10);
  const pid=Number(readFileSync(join(root,'pid'),'utf8'));
  assert.ok(Number.isSafeInteger(pid) && pid>0);
  controller.abort();
  await assert.rejects(pending,/E_NATIVE_CANCELLED/);
  assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
  console.log('project mode cancelled and reaped helper');
} finally {rmSync(root,{recursive:true,force:true});}
