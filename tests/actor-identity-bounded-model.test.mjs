import test from 'node:test';
import assert from 'node:assert/strict';
import {encodeActorIdentity as encode, decodeActorIdentity as decode} from '../src/actor-identity-v1.mjs';

// Independent reference framing for a finite domain of valid trusted-host values.
const tag = n => Buffer.from([n]);
function field(s) {
  const bytes = Buffer.from(s, 'utf8');
  return Buffer.concat([Buffer.from([bytes.length >>> 8, bytes.length & 255]), bytes]);
}
function key(k) {
  switch (k.kind) {
    case 'string': return Buffer.concat([tag(1), field(k.value)]);
    case 'uuid': return Buffer.concat([tag(2), Buffer.from(k.value.replaceAll('-', ''), 'hex')]);
    case 'u64': case 'i64': {
      const b = Buffer.alloc(9);
      b[0] = k.kind === 'u64' ? 3 : 4;
      if (k.kind === 'u64') b.writeBigUInt64BE(k.value, 1);
      else b.writeBigInt64BE(k.value, 1);
      return b;
    }
    case 'compound': return Buffer.concat([tag(5), tag(k.items.length), ...k.items.map(key)]);
    default: throw Error('unexpected model key');
  }
}
const reference = x => Buffer.concat([Buffer.from('4f41494401', 'hex'), field(x.tenant), field(x.namespace), field(x.actor_type), key(x.key)]);
const atom = [
  {kind:'string', value:'a'}, {kind:'string', value:'aa'}, {kind:'string', value:'é'},
  {kind:'string', value:'0'}, {kind:'uuid', value:'00000000-0000-0000-0000-000000000000'},
  {kind:'u64', value:0n}, {kind:'u64', value:18446744073709551615n},
  {kind:'i64', value:0n}, {kind:'i64', value:-1n}, {kind:'i64', value:-9223372036854775808n},
];
function* keys() {
  yield* atom;
  for (const a of atom) for (const b of atom) {
    yield {kind:'compound',items:[a,b]};
    for (const c of atom) yield {kind:'compound',items:[a,b,c]};
  }
}

test('bounded OAID reference equality, injectivity and prefix freedom', () => {
  const seen = new Set();
  let n = 0;
  for (const tenant of ['a','aa']) for (const namespace of ['b','bb']) for (const actor_type of ['c','cc']) for (const k of keys()) {
    const x = {tenant, namespace, actor_type, key:k};
    const bytes = encode(x);
    assert.deepEqual(Buffer.from(bytes), reference(x));
    assert.deepEqual(decode(bytes), x);
    const hex = Buffer.from(bytes).toString('hex');
    assert.equal(seen.has(hex), false);
    seen.add(hex);
    n++;
  }
  const ordered = [...seen].sort();
  for (let i = 1; i < ordered.length; i++) assert.equal(ordered[i].startsWith(ordered[i-1]), false);
  assert.equal(n, 8880);
  console.log(`OAID_BOUNDED_MODEL|identities=${n}|unique=${seen.size}|adjacent_prefix_checks=${n-1}`);
});

test('finite model detects loss of numeric kind and compound order', () => {
  const shape = k => ({tenant:'a',namespace:'b',actor_type:'c',key:k});
  const u = key(atom[5]), i = key(atom[7]);
  assert.notDeepEqual(u,i);
  const erased = b => Buffer.concat([tag(3), b.subarray(1)]);
  assert.deepEqual(erased(u),erased(i));
  const a = atom[0], b = atom[1];
  const ab = {kind:'compound',items:[a,b]}, ba = {kind:'compound',items:[b,a]};
  assert.notDeepEqual(encode(shape(ab)),encode(shape(ba)));
  const sorted = k => Buffer.concat(k.items.map(key).sort(Buffer.compare));
  assert.deepEqual(sorted(ab),sorted(ba));
});
