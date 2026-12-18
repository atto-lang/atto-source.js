import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeCallableEffectSpellingV1 as normalize } from '../src/callable-effect-spelling-v1.mjs';
const names = ['Throws','Raises','Panics','Suspends','Blocking','Allocates','Locks','Spawns',
  'Sends','Receives','Nondeterministic','Unsafe'];
const entry = (form,token) => ({form,token});
test('all 4096 rows agree across trailing, annotation and mixed forms', () => {
  let checks=0, duplicates=0;
  for (let mask=0;mask<4096;mask++) {
    const a=[],b=[],mixed=[],expected=[];
    for (let i=0;i<12;i++) if (mask & (1<<i)) {
      const name=names[i];
      a.push(entry('TRAILING',name.toLowerCase())); b.push(entry('ANNOTATION',name));
      mixed.push(i===3?entry('PREFIX','susp'):i%2?b.at(-1):a.at(-1));
      expected.push(name.toUpperCase());
    }
    for (const row of [a,b,mixed]) { assert.deepEqual(normalize(row),expected); checks++; }
    for (const e of b) { assert.throws(()=>normalize([...a,e]),/E_EFFECT_HEADER/); duplicates++; }
  }
  assert.equal(checks,12288); assert.equal(duplicates,24576);
});
test('aliases, casing, unsupported forms and immutable output',()=>{
  for (const token of ['susp','suspends','⧖','∂']) {
    assert.deepEqual(normalize([entry('PREFIX',token)]),['SUSPENDS']);
    assert.throws(()=>normalize([entry('PREFIX',token),entry('TRAILING','susp')]),/E_EFFECT_HEADER/);
  }
  for (const e of [entry('ANNOTATION','suspends'),entry('TRAILING','Suspends'),
    entry('PREFIX','locks'),entry('ANNOTATION','Unknown'),entry('TRAILING','suspends '),
    entry('TRAILING',''),entry('ANNOTATION','Throws(Error)'),entry('INVALID','Locks')])
    assert.throws(()=>normalize([e]),/E_EFFECT_HEADER/);
  assert.ok(Object.isFrozen(normalize([entry('ANNOTATION','Locks')])));
});
