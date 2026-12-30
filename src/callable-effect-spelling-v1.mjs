// Compiler-owned header normalization only; not parser admission or authority.
const atoms = Object.freeze(['Throws','Raises','Panics','Suspends','Blocking','Allocates',
  'Locks','Spawns','Sends','Receives','Nondeterministic','Unsafe']);
const trailing = new Map(atoms.map(a => [a.toLowerCase(), a]));
trailing.set('susp', 'Suspends');
const annotation = new Map(atoms.map(a => [a, a]));
const prefix = new Map(['susp','suspends','⧖','∂'].map(a => [a,'Suspends']));
const forms = new Map([['PREFIX',prefix],['TRAILING',trailing],['ANNOTATION',annotation]]);
function reject() { throw new Error('E_EFFECT_HEADER: invalid or duplicate effect spelling'); }
export function normalizeCallableEffectSpellingV1(entries) {
  if (!Array.isArray(entries) || entries.length > atoms.length) reject();
  const row = new Set();
  for (const e of entries) {
    if (!e || typeof e.form !== 'string' || typeof e.token !== 'string') reject();
    const atom = forms.get(e.form)?.get(e.token);
    if (!atom || row.has(atom)) reject();
    row.add(atom);
  }
  return Object.freeze(atoms.filter(a => row.has(a)).map(a => a.toUpperCase()));
}
