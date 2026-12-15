// Host-only candidate finite data-profile validation. No authorization or guest compilation.
function checkFiniteOntology(input) {
  // Caller supplies an acquired, bounded byte view in a trusted host realm.
  // Reject non-Uint8Array and shared buffers using intrinsic brand checks.
  const proto = Object.getPrototypeOf(Uint8Array.prototype);
  const get = (key, object) => Reflect.apply(Object.getOwnPropertyDescriptor(proto, key).get, object, []);
  let size, backing;
  try {
    if (get(Symbol.toStringTag, input) !== "Uint8Array") return "INVALID";
    size = get("byteLength", input);
    backing = get("buffer", input);
    Reflect.apply(Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "byteLength").get, backing, []);
    const resizable = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "resizable");
    if (resizable && Reflect.apply(resizable.get, backing, [])) return "INVALID";
  } catch {
    return "INVALID";
  }
  if (size > 65536) return "INDETERMINATE";
  if (size === 0) return "INVALID";
  // Typed-array constructor copies actual elements, not user-defined iterators.
  let bytes;
  try { bytes = new Uint8Array(input); } catch { return "INVALID"; }
  if (bytes.length !== size || bytes[size - 1] !== 10) return "INVALID";
  let records = 0;
  for (const b of bytes) {
    if (b === 10) records++;
    else if (b < 33 || b > 126) return "INVALID";
  }
  const header = "ATTO-ONTOLOGY-FINITE/1";
  if (size < header.length + 1 || bytes[header.length] !== 10) return "INVALID";
  for (let i = 0; i < header.length; i++) if (bytes[i] !== header.charCodeAt(i)) return "INVALID";
  if (records - 1 > 512) return "INDETERMINATE";

  const constants = new Map(), relations = new Map(), rules = new Set();
  const id = s => /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,63}$/.test(s);
  const variable = s => /^\?[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(s);
  const atom = (terms, env, head, ground) => {
    const signature = relations.get(terms[0]);
    if (!signature || terms.length !== signature.length + 1) return false;
    for (let j = 1; j < terms.length; j++) {
      const term = terms[j], type = signature[j - 1];
      if (!ground && variable(term)) {
        if (env.has(term)) {
          if (env.get(term) !== type) return false;
        } else {
          if (head) return false;
          env.set(term, type);
        }
      } else if (constants.get(term) !== type) return false;
    }
    return true;
  };
  let section = -1, previous = "", start = header.length + 1;
  for (let end = start; end < size; end++) {
    if (bytes[end] !== 10) continue;
    if (end - start > 1024) return "INDETERMINATE";
    const line = String.fromCharCode(...bytes.subarray(start, end));
    start = end + 1;
    const fields = line.split("|");
    if (fields.some(x => x.length === 0)) return "INVALID";
    const tag = ["C", "R", "F", "Q"].indexOf(fields[0]);
    if (tag < 0 || tag < section || (tag === section && line <= previous)) return "INVALID";
    section = tag;
    previous = line;
    if (tag === 0) {
      if (fields.length !== 3 || !id(fields[1]) || !id(fields[2]) || constants.has(fields[1])) return "INVALID";
      constants.set(fields[1], fields[2]);
    } else if (tag === 1) {
      if (fields.length > 10) return "INDETERMINATE";
      if (fields.length < 2 || !fields.slice(1).every(id) || relations.has(fields[1])) return "INVALID";
      relations.set(fields[1], fields.slice(2));
    } else if (tag === 2) {
      if (!atom(fields.slice(1), new Map(), false, true)) return "INVALID";
    } else {
      if (fields.length > 11) return "INDETERMINATE";
      if (fields.length < 3 || !id(fields[1]) || rules.has(fields[1])) return "INVALID";
      const env = new Map();
      for (const body of fields.slice(3)) if (!atom(body.split(","), env, false, false)) return "INVALID";
      if (!atom(fields[2].split(","), env, true, false)) return "INVALID";
      rules.add(fields[1]);
    }
  }
  return "COMPLETE";
}

export { checkFiniteOntology };
