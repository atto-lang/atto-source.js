// Host reference, not compiler emission or trusted evidence admission.
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const fields = ['literal','payload','schema','options','provider','engine','engine_version','policy','level'];
const levels = ['parse','prepare','plan','execute'];
export function obligationKey(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== fields.length || !fields.every(k => Object.hasOwn(value,k))) throw new TypeError('fields');
  const v = fields.map(k => value[k]);
  if (!v.slice(0,8).every(x => typeof x === 'string' && x.length === 64 && /^[0-9a-f]+$/.test(x)) || !levels.includes(v[8])) throw new TypeError('value');
  return createHash('sha256').update('atto.checked-string.obligation.v1\n'+v.join('\n')+'\n','ascii').digest('hex');
}
const base = Object.fromEntries(fields.slice(0,8).map((k,i)=>[k,String(i).repeat(64)]));
assert.equal(obligationKey({...base,level:'prepare'}),'11371b00f42d950faaf1c8a4546b166343a43aaf107be696950d68ff918a87bd');
const keys = new Set();
for (let i=0;i<256;i++) for (const level of levels) {
  const value = {...base,level};
  for(let j=0;j<8;j++) if(i & (1<<j)) value[fields[j]]='f'.repeat(64);
  const key=obligationKey(value);
  assert.ok(!keys.has(key)); keys.add(key);
  assert.equal(key,obligationKey(Object.fromEntries(Object.entries(value).reverse())));
}
for(const bad of ['A'.repeat(64),'a'.repeat(63),'a'.repeat(64)+'\n',null,42]) assert.throws(()=>obligationKey({...base,level:'prepare',payload:bad}),TypeError);
assert.throws(()=>obligationKey({...base,level:'unknown'}),TypeError);
assert.throws(()=>obligationKey({...base,level:'prepare',extra:1}),TypeError);
assert.throws(()=>obligationKey(base),TypeError);
console.log(`${keys.size} keys, 1024 order checks, 8 negative controls, shared known answer passed`);
