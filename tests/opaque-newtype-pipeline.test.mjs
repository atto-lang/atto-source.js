import test from 'node:test';
import assert from 'node:assert/strict';
import {compile, check, compileUntrusted, compileToIR, CompileError} from '@atto-lang/source-js';
import corpus from './opaque-newtypes-v1.json' with {type:'json'};

async function run(source) {
  const js = compile(source);
  const guest = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
  return guest.main();
}
for (const c of corpus.cases) test('ordinary pipeline ' + c.id, async () => {
  const source = '/* nested /* comment */ */ ' + c.source;
  if (c.kind === 'PASS') {
    assert.equal(check(source), true);
    assert.equal(await run(source), BigInt(c.expected_exit));
    for (const entry of [compileUntrusted,compileToIR]) assert.throws(()=>entry(source),CompileError);
  } else {
    for (const entry of [check,compile])
      assert.throws(()=>entry(source), {name:'CompileError',code:c.expected_error});
  }
});

const probe = (low,high,n) => `define newtype Port(i64) where value gte 1 and value lte 3; end
nosusp fnc verify(i64 raw) -> Result<Port, RangeError> {
  if raw gte ${low} and raw lte ${high} then
    return Port.try_from(raw);
  else
    return Port.try_from(raw);
  fi
}
pub fnc main(): int {
  return match verify(${n}) over on Ok(port) -> port.to_base(), on Err(_) -> -1, end;
}`;
test('guard implication eliminates only the proven true-edge check', async () => {
  for (let a=0;a<=4;a++) for(let b=a;b<=4;b++) for(let n=-1;n<=5;n++){
    const source = probe(a,b,n);
    assert.equal(compile(source).split('error:"RangeError"').length-1,a>=1 && b<=3 ? 1 : 2);
    assert.equal(await run(source),BigInt(n>=1 && n<=3 ? n : -1));
  }
});
test('unrelated bindings retain checks, mismatched evidence rejected', async () => {
  const s=probe(1,3,2).replace('if raw', 'val i64 other = 7; if raw');
  assert.equal(await run(s.replace('try_from(raw)','try_from(other)')),-1n);
  assert.throws(()=>compile(s.replace('and raw','and other')), {code:'E_RANGE_UNPROVEN'});
});
test('existing admission and source limits remain effective', async () => {
  const s=probe(1,3,1);
  for (const [source,re] of [
    [s.replace('Port','Future'), /E_RESERVED|E_NEWTYPE/],
    [s.replace('nosusp','suspends'), /E_SUSPENDS/],
    [s.replace('nosusp','@noalloc'), /E_NOALLOC/],
    [s.replace('nosusp','pub'), /E_NEWTYPE_ABI/],
    [s+'//\0', /NUL/],
    [s+' rt fail',/E_REMOVED_RT_FAIL/],
    [s.replace('Port','actor'),/E_NEWTYPE/],
    [s.replace('gte','> ='),/E_RANGE_UNPROVEN/]
  ]) assert.throws(()=>compile(source),re);
  assert.equal(await run('// define newtype Misleading(i64);\npub fnc main(): int { return 42; }'),42n);
});

test('nominal declarations cannot reinterpret built-in types as integers',async()=>{
  for(const id of ['bool','u64','string','f64','i32','String','Option','Array','Pointer','Arc','Mutex']) {
    const source = `define newtype ${id}(i64); fnc main() -> i64 {
      val ${id} x = ${id}.from_const(7); return x.to_base(); }`;
    for(const entry of [check,compile]) assert.throws(()=>entry(source),{code:'E_SYNTAX'});
  }
  assert.equal(await run('define newtype ArrayId(i64); fnc main() -> i64 { val ArrayId x = ArrayId.from_const(7); return x.to_base(); }'),7n);
});
