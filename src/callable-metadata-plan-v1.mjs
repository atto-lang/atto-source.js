// Compiler-internal, bounded shape planner. Not a declaration/type/ownership witness.
// Input arrays and records are trusted compiler data, not guest objects.
export const CAP = 16;
const validName = s => typeof s === 'string' && s.length <= 128 &&
  /^[A-Za-z_][A-Za-z0-9_]*$/.test(s) && s !== 'self' && s !== 'this';
const validType = t => t === 'i64' || t === 'boolean' || t === 'string';
const fail = status => Object.freeze({status,supplied:0,defaults:0,mapping:Object.freeze([])});
export function build(schema, items, ordinary) {
  if (![schema,items,ordinary].every(Array.isArray)) return fail('schema');
  if ([schema,items,ordinary].some(a=>a.length>CAP)) return fail('limit');
  if (!schema.length) return fail('schema');
  for (let i=0;i<schema.length;i++) {
    const s=schema[i];
    if (!s || !validName(s.name) || !validType(s.type) || typeof s.hasDefault!=='boolean' ||
        schema.slice(0,i).some(p=>p.name===s.name) || ordinary.includes(s.name)) return fail('schema');
  }
  let seen=0,defaults=0;
  const mapping=[];
  for (const item of items) {
    const j=item?schema.findIndex(s=>s.name===item.name):-1;
    if(j<0)return fail('unknown');
    const bit=1<<j;
    if(seen&bit)return fail('duplicate');
    if(!validType(item.type)||item.type!==schema[j].type)return fail('type');
    seen|=bit;mapping.push(j);
  }
  for(let j=0;j<schema.length;j++)if(!(seen&(1<<j))) {
    if(!schema[j].hasDefault)return fail('missing');
    defaults|=1<<j;
  }
  return Object.freeze({status:'ok',supplied:items.length,defaults,mapping:Object.freeze(mapping)});
}
