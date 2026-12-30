import test from 'node:test';
import assert from 'node:assert/strict';
import {compileNativeMain,compileUntrusted,compile} from '../src/compiler.mjs';
import {compileNativeNodeMain} from '../src/native-host.node.mjs';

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
