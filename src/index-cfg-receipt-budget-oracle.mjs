import assert from 'node:assert/strict';
import {fitsQuotedCfgUnit, CFG_RECEIPT_BYTE_LIMIT as LIMIT} from './index-cfg-receipt-budget.mjs';
const bytes = s => Buffer.byteLength(JSON.stringify(s), 'utf8');
let comparisons = 0, rawOnly = 0, unitOnly = 0;
function compare(key) {
  const n = bytes(key);
  for (const cap of [n-1,n,n+1]) {
    const expected = n <= cap;
    assert.equal(fitsQuotedCfgUnit(key, cap), expected);
    rawOnly += Number((Buffer.byteLength(key,'utf8')+2 <= cap) !== expected);
    unitOnly += Number((key.length+2 <= cap) !== expected);
    comparisons++;
  }
}
for (let cp=0;cp<=0x10ffff;cp++) compare('a'+String.fromCodePoint(cp)+'b');
// Exercise joins across UTF-16 boundaries, escaped and ordinary scalars.
const atoms = ['', 'a', 'é', '😀', '\ud800', '\udc00', '\u0000', '\n', '"', '\\', '/'];
for (const a of atoms) for (const b of atoms) for (const c of atoms) compare(a+b+c);
let boundaries=0;
for (const key of ['x'.repeat(LIMIT-2), 'é'.repeat((LIMIT-2)/2), '"'.repeat((LIMIT-2)/2)]) {
  assert.equal(bytes(key), LIMIT); assert.equal(fitsQuotedCfgUnit(key),true); boundaries++;
  assert.equal(fitsQuotedCfgUnit(key+'x'),false); boundaries++;
}
for (const [key,limit] of [[null,LIMIT],['x',1],['x',NaN],['x',Infinity],['x',2.5]]) {
  assert.equal(fitsQuotedCfgUnit(key,limit),false); boundaries++;
}
assert.equal(comparisons, (0x110000+atoms.length**3)*3);
assert.ok(rawOnly>0 && unitOnly>0);
console.log(`JS_CFG_KEY_ORACLE_PASS comparisons=${comparisons} raw_only_mutant=${rawOnly} unit_only_mutant=${unitOnly} boundaries=${boundaries}`);
