import test from 'node:test';
import assert from 'node:assert/strict';
import {compileOpaqueNewtypes as compile} from '@atto-lang/source-js/opaque-newtypes-v1';
import corpus from './opaque-newtypes-v1.json' with {type: 'json'};

async function execute(source) {
  const js = compile(source);
  assert.equal(compile(source), js);
  const guest = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
  assert.deepEqual(Object.keys(guest), ['main']);
  return guest.main();
}
function deny(source, code) {
  let artifact;
  assert.throws(() => { artifact = compile(source); }, {code});
  assert.equal(artifact, undefined);
}
for (const c of corpus.cases) test(c.id, async () => {
  if (c.kind === 'PASS') assert.equal(await execute(c.source), BigInt(c.expected_exit));
  else deny(c.source, c.expected_error);
});

const interval = (lo, hi) => 'define newtype X(i64) where value >= '+lo+' and value <= '+hi+'; end ';
const literal = n => 'fnc main() -> i64 { val X x = X.from_const('+n+'); return 42; }';
const dynamic = n => 'fnc make(i64 n) -> Result<X, RangeError> { return X.try_from(n); }'+
  'fnc main() -> i64 { return match make('+n+') over on Ok(_) -> 42, on Err(_) -> -1, end; }';
test('exact static and dynamic boundaries agree', async () => {
  const min = -(1n<<63n), max = (1n<<63n)-1n;
  for (const [lo,hi] of [[min,min],[-3n,2n],[1n,65535n],[9007199254740993n,9007199254740993n],[max,max]]) {
    const decl = interval(lo, hi);
    for (const n of new Set([lo-1n,lo,hi,hi+1n,0n,min,max])) {
      const valid = lo <= n && n <= hi;
      if (valid) {
        assert.equal(await execute(decl+literal(n)),42n);
        assert.doesNotMatch(compile(decl+literal(n)), /RangeError|>=|<=/);
      } else deny(decl+literal(n),'E_RANGE_INVALID');
      if (n < min || n > max) deny(decl+dynamic(n),'E_RANGE_INVALID');
      else assert.equal(await execute(decl+dynamic(n)), valid ? 42n : -1n);
    }
  }
});
test('identical ranges preserve declaration identity through calls, returns and Results', async () => {
  const both = interval(1,3)+interval(1,3).replace('X','Y');
  const use = 'fnc through(X x) -> X { return x; } fnc main() -> i64 { val X y = through(X.from_const(2)); return 42; }';
  assert.equal(await execute(both+use),42n);
  for (const invalid of [use.replace('X.from','Y.from'), use.replace('-> X','-> Y'),
    dynamic(2).replace('X.try','Y.try'), literal(2).replace('return 42','return x'),
    dynamic(2).replace('X.try_from(n)','X.try_from(X.from_const(2))'),
    dynamic(2).replace('-> -1','-> X.from_const(1)')])
    deny(both+invalid,'E_NEWTYPE_MISMATCH');
});
test('only complete, unambiguous checks admit a module', () => {
  const decl = interval(1,3);
  deny(decl+decl+literal(1),'E_NEWTYPE_DUPLICATE');
  deny(decl+literal('x'),'E_RANGE_UNPROVEN');
  deny(decl+dynamic(1).replace('on Err(_) -> -1,',''),'E_NEWTYPE_MATCH');
  deny(decl+dynamic(1).replace('on Err','on Ok'),'E_NEWTYPE_MATCH');
  deny(decl+dynamic(2).replace('match make(2)','match 2'),'E_NEWTYPE_MISMATCH');
  deny(decl+literal(1)+' garbage','E_NEWTYPE_SYNTAX');
  deny(decl+literal(1).replace('X.from_const(1)','1 as X'),'E_NEWTYPE_CONSTRUCTION');
  deny(interval(1,'9223372036854775808')+literal(1),'E_RANGE_INVALID');
});
test('success payload remains nominal and scoped to Ok until explicit extraction', async () => {
  const n = 9007199254740993n;
  const decl = interval(n,n);
  const read = x => dynamic(x).replace('Ok(_) -> 42','Ok(p) -> p.to_base()');
  assert.equal(await execute(decl+read(n)),n);
  assert.equal(await execute(decl+read(n-1n)),-1n);
  assert.equal(await execute(decl+literal(n).replace('return 42','return x.to_base()')),n);
  deny(decl+read(n).replace('p.to_base()', 'p'),'E_NEWTYPE_MISMATCH');
  deny(decl+read(n).replace('-> -1','-> p.to_base()'),'E_NEWTYPE_UNKNOWN');
  deny(decl+read(n).replace('Err(_)','Err(e)'),'E_NEWTYPE_MATCH');
});
