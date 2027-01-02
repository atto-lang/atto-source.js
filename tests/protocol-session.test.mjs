import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2, compileVerifiedStrict} from '../src/program-v2.mjs';

const source = `define protocol Door as
 initial Locked
 state Locked as on Unlock -> Open replies Key end
 state Open as on Shut -> Done replies Receipt end
 terminal state Done
end
define actor Guard implements Door as end
pub fnc main(): int {
 val a = await spawn Guard();
 val p = a.call(Unlock());
 val (key: Key, b) = await p?;
 val t = b.call(Shut());
 val (_, c) = await t?;
 c.complete_protocol();
 return 0;
}`;
for (const compile of [compileProgramV2,compileVerifiedStrict]) {
  test(compile.name+' tracks owners and pending replies',()=>{
    for (const [before,after,code] of [
      ['return 0;', 'return 0;', 'RUNTIME_UNSUPPORTED'],
      ['b.call','a.call','AFFINE_HANDLE'],
      ['val (_, c)', 'val (key, c)', 'AFFINE_HANDLE'],
      ['key: Key','key: Receipt','REPLY_MISMATCH'],
      ['await p?', 'await p','REPLY_REQUIRED'],
      ['b.call(Shut','b.call(Unlock','ILLEGAL_MESSAGE_STATE'],
      ['c.complete_protocol();','','TERMINAL_INCOMPLETE'],
      ['return 0;', 'spawn Guard(); return 0;', 'CFG_UNSUPPORTED'],
      ['return 0;', 'val extra = await spawn Guard(); return 0;', 'TERMINAL_INCOMPLETE'],
      ['return 0;', 'c.complete_protocol(); return 0;', 'AFFINE_HANDLE'],
      ['val (_, c) = await t?;\n c.complete_protocol();', '', 'REPLY_REQUIRED'],
    ]) {
      assert.ok(source.includes(before));
      assert.throws(()=>compile(source.replace(before,after)),e=>e.code==='E_PROTOCOL_'+code);
    }
  });
}
