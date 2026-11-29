import assert from 'node:assert/strict';
import {validIndexUnitPath} from './index-unit-path-v1.mjs';
// Independent byte-length / Unicode-property oracle.
const reference = s => typeof s === 'string' && s.endsWith('.atto') &&
  Buffer.byteLength(s, 'utf8') <= 1024 &&
  Buffer.from(s, 'utf8').toString('utf8') === s &&
  !/[\p{Cc}:\\]/u.test(s) && s.split('/').every(p => p && p !== '.' && p !== '..');
let cases = 0, asciiMisses = 0, utf16BudgetMisses = 0;
function check(s) {
  const expected = Boolean(reference(s));
  assert.equal(validIndexUnitPath(s), expected);
  cases++;
  const ascii = typeof s === 'string' && s.length <= 1024 && s.endsWith('.atto') && s.split('/').every(p=>p!=='.'&&p!=='..'&&/^[A-Za-z0-9_.-]+$/.test(p));
  if (ascii !== expected) asciiMisses++;
  if (typeof s === 'string' && !expected && s.length <= 1024 && Buffer.byteLength(s, 'utf8') > 1024) utf16BudgetMisses++;
}
for (let cp = 0; cp <= 0x10ffff; cp++) check('src/x' + String.fromCodePoint(cp) + 'y.atto');
const components = ['', '.', '..', 'a', 'é', 'a b', 'a"b', 'a:b', 'a\\b', '\u0000', '🙂'];
for (const a of components) for (const b of components) for (const c of components) check(a+'/'+b+'/'+c+'.atto');
for (const ch of ['a', 'é', '漢', '🙂']) for (let n=250; n<=1030; n++) check(ch.repeat(n)+'.atto');
for (const s of [null, 1, '', 'src/x.ores', '/x.atto', 'src//x.atto', 'x.atto\n', '\ud800.atto', '\udc00.atto']) check(s);
assert.ok(asciiMisses > 0 && utf16BudgetMisses > 0);
console.log(JSON.stringify({cases, assertions:cases+1, asciiMisses, utf16BudgetMisses}));
