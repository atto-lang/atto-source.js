import test from 'node:test';
import assert from 'node:assert/strict';
import {canBorrowStructural, canAssignNominal} from '../src/structural-types.mjs';

// Independent finite reference: each source slot is absent, public int,
// public string, private int or private string. Each target is absent,
// int or string. Compare the actual typed relation against bit-set inclusion.
const names = ['a', 'b', 'c'];
const field = (name, type, visible) => ({name, type, public: visible});
function digits(code, radix) {
  return names.map(() => { const d = code % radix; code = Math.floor(code / radix); return d; });
}
function mask(slots, value) {
  return slots.reduce((bits, d, i) => bits | (d === value ? 1 << i : 0), 0);
}

test('finite structural width refinement: 27,000 cases against independent masks', () => {
  let checked = 0;
  for (let s = 0; s < 125; s++) {
    const src = digits(s, 5);
    const fields = src.flatMap((d, i) => d === 0 ? [] :
      [field(names[i], d === 1 || d === 3 ? 'int' : 'string', d <= 2)]);
    for (let t = 0; t < 27; t++) {
      const dst = digits(t, 3);
      const wanted = dst.flatMap((d, i) => d === 0 ? [] :
        [field(names[i], d === 1 ? 'int' : 'string', true)]);
      const shapeMatches =
        (mask(dst, 1) & ~mask(src, 1)) === 0 &&
        (mask(dst, 2) & ~mask(src, 2)) === 0;
      for (const actor of [false, true]) {
        for (const mutable of [false, true]) {
          for (const readOnly of [false, true]) {
            const expected = shapeMatches && !actor && !mutable && readOnly;
            assert.equal(canBorrowStructural(
              {kind: 'record', fields, actor},
              {kind: 'interface', fields: wanted, mutable, readOnly}
            ), expected, JSON.stringify({s, t, actor, mutable, readOnly}));
            checked++;
          }
        }
      }
    }
  }
  assert.equal(checked, 27000);
});

test('structural projection never implies nominal assignment', () => {
  for (const type of ['int', 'string', 'bool']) {
    const source = {kind: 'class', name: 'Source', fields: [field('a', type, true)]};
    const target = {kind: 'interface', name: 'Target', readOnly: true, fields: [field('a', type, true)]};
    assert.equal(canBorrowStructural(source, target), true);
    assert.equal(canAssignNominal(source, target), false);
  }
});
