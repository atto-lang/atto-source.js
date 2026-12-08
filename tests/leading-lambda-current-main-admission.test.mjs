import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compile, compileUntrusted, compileToIR, IncrementalSession} from '../src/compiler.mjs';

const guest='pub fnc main(): int { const offset = 2; const f = <int> |int x| -> x + offset; return f(40); }';

test('trusted direct callable profile does not change untrusted or incremental admission', async () => {
  const code=compile(guest);
  const module=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(code));
  assert.equal(module.main(),42n);
  for(const entry of [compileUntrusted,compileToIR,s=>new IncrementalSession().build(s)])
    assert.throws(()=>entry(guest), /error:/);
  const ordinary='pub fnc main(): int { return 40+2; }';
  assert.equal(compile(ordinary),new IncrementalSession().build(ordinary).code);
  assert.match(compileUntrusted(ordinary), /_cooperate/);
  assert.equal(compile('// • and | in comment\n'+ordinary),compile(ordinary));
});

test('direct callable rejects unsupported effect and allocation contracts', () => {
  assert.throws(()=>compile(guest.replace('main(): int','main(): int suspends')), /E_SUSPENDS_UNSUPPORTED/);
  assert.throws(()=>compile('@noalloc '+guest), /error:/);
  assert.throws(()=>compile(guest.replace('const offset = 2','const offset = RawPointer')), /error:/);
});
