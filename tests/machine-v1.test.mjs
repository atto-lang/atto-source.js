import {compileMachineV1} from '@atto-lang/source-js/machine-v1.node';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('host boundary and checked projection', async t => {
  const root=mkdtempSync(join(tmpdir(),'atto-machine-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const frontend=join(root,'frontend');
  const stub=(text,status=0)=>writeFileSync(frontend,
    '#!/bin/sh\n[ "$1" = projection ] || exit 3\nprintf "%s\\n" "'+text+'"\nexit '+status+'\n',{mode:0o700});
  assert.throws(()=>compileMachineV1('', 'relative'), TypeError);
  for (const bad of ['\x00','\u0080','a'.repeat(65537)])
    assert.throws(()=>compileMachineV1(bad,frontend),TypeError);
  for (const bad of ['v0 3 p0','v1 0 p0','v1 1 p1','v1 2 p0 p1','v1 2 z0','v1 1 p0;','v1 1 '+'p0 '.repeat(128)]) {
    stub('atto.scalar.projection.'+bad);
    assert.throws(()=>compileMachineV1('',frontend),/invalid projection/);
  }
  stub('atto.scalar.projection.v1 3 p0 p2 z1',1);
  assert.throws(()=>compileMachineV1('',frontend),/frontend failure/);
  stub('atto.scalar.projection.v1 3 p0 p2 z1');
  const code=compileMachineV1('',frontend);
  const {entry}=await import('data:text/javascript,'+encodeURIComponent(code));
  assert.equal(entry(-9223372036854775808n,0n,4n),-9223372036854775808n);
  assert.equal(entry(1n,-1n,9223372036854775807n),9223372036854775807n);
  for (const bad of [1,NaN,9223372036854775808n,-9223372036854775809n,{},null])
    assert.throws(()=>entry(1n,0n,bad),TypeError);
  assert.throws(()=>entry(1n,0n),TypeError);
  assert.throws(()=>entry(1n,0n,3n,4n),TypeError);
});
