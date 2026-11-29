// Bounded attached-struct construction: select a declared fieldwise constructor.
// Inputs are compiler-owned nominal metadata and typed expression code, not source text.
export function planContextualMake(owner, entries) {
  const fail = message => { throw new Error('E_ATTACHED_STRUCT: ' + message); };
  const typed = item => item !== null && typeof item === 'object' &&
    typeof item.type === 'string' && item.type.length > 0;
  if (!owner || !Array.isArray(owner.fields) || !Array.isArray(owner.ctors) || !Array.isArray(entries))
    fail('missing expected nominal owner or initializer list');
  const fields = new Map();
  for (const field of owner.fields) {
    if (!typed(field) || typeof field.name !== 'string' || !field.name || fields.has(field.name))
      fail('invalid or duplicate nominal field metadata');
    fields.set(field.name, field);
  }
  if (entries.length !== owner.fields.length) fail('incomplete fieldwise initialization');
  const positions = new Map();
  for (const [index, entry] of entries.entries()) {
    if (!typed(entry) || typeof entry.name !== 'string') fail('invalid contextual field initializer');
    const field = fields.get(entry.name);
    if (!field || positions.has(entry.name) || field.type !== entry.type) fail('invalid contextual field initializer');
    positions.set(entry.name, index);
  }
  const candidates = [];
  const identities = new Set();
  for (const ctor of owner.ctors) {
    if (!ctor || typeof ctor.id !== 'string' || !ctor.id || identities.has(ctor.id) ||
        !Array.isArray(ctor.formals) || !Array.isArray(ctor.fieldParams) ||
        !Array.from(ctor.formals).every(typed) || ctor.fieldParams.length !== owner.fields.length ||
        !Array.from(ctor.fieldParams).every(slot => Number.isInteger(slot) && slot >= 0 && slot < ctor.formals.length))
      fail('invalid or duplicate constructor metadata');
    identities.add(ctor.id);
    // Non-fieldwise authored constructors remain legal but ineligible.
    if (ctor.formals.length !== entries.length) continue;
    const order = Array(ctor.formals.length).fill(-1);
    let valid = true;
    for (const [index, field] of owner.fields.entries()) {
      const slot = ctor.fieldParams[index];
      if (!Number.isInteger(slot) || slot < 0 || slot >= order.length || order[slot] !== -1 || ctor.formals[slot].type !== field.type) { valid = false; break; }
      order[slot] = positions.get(field.name);
    }
    if (valid && order.every(i => i >= 0)) candidates.push({ id: ctor.id, order });
  }
  if (candidates.length !== 1) fail('missing or ambiguous fieldwise constructor');
  return candidates[0];
}
