// Host-only byte parity witness for the shared checked-string bundle publisher.
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const digest = b => createHash('sha256').update(b).digest('hex');
export function build(entries) {
  if (!Array.isArray(entries) || entries.length > 4096) throw new TypeError('entries');
  const files = new Map(), records = [];
  let total = 0;
  for (const item of entries) {
    if (!Array.isArray(item) || item.length !== 5) throw new TypeError('entry');
    const [literal, provider, schema, options, data] = item;
    if (![literal, provider, schema, options].every(v => typeof v === 'string' && v.length === 64 && /^[0-9a-f]+$/.test(v)) || !Buffer.isBuffer(data)) throw new TypeError('value');
    const file = literal + '.payload';
    if (files.has(file) || (total += data.length) > 16*1024*1024) throw new TypeError('duplicate or budget');
    const bytes = Buffer.from(data);
    files.set(file, bytes);
    records.push({file, literal, options, payload:digest(bytes), provider, schema, size:bytes.length});
  }
  records.sort((a,b)=>a.literal<b.literal?-1:a.literal>b.literal?1:0);
  files.set('manifest.json', Buffer.from(JSON.stringify({entries:records,version:1})+'\n','ascii'));
  return new Map([...files].sort(([a],[b])=>a<b?-1:a>b?1:0));
}
const entry = (i,data) => [String(i).repeat(64),'a'.repeat(64),'b'.repeat(64),'c'.repeat(64),data];
const data = Buffer.from('UPDATE x SET y=1');
const entries = [entry(1,data),entry(2,Buffer.from([13,10,0])),entry(3,data)];
const expected = build(entries);
assert.equal(digest(expected.get('manifest.json')),'d5384ebf7e1680ad46c04cf95903b5557dd4f3fcc3b9585e13b4486b9cf7cf48');
for(const p of [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]]) assert.deepEqual(build(p.map(i=>entries[i])),expected);
for(const bad of [[entries[0],entries[0]], [['../x',...entries[0].slice(1)]], [entry(1,'text')], [entry(1,Buffer.alloc(16*1024*1024+1))], Array(4097).fill(entries[0])]) assert.throws(()=>build(bad),TypeError);
data.fill(0);
assert.equal(digest(expected.get('1'.repeat(64)+'.payload')),'af75c143d02b75ec4f4e467a0400f7a1a83ab3eff4a991c7fa6a3ac5280e90bc');
console.log('6 permutations, 5 negative controls, input copy and shared manifest known answer passed');
