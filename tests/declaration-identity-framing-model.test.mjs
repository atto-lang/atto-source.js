import test from 'node:test';

function framingModel() {
  // ASCII-only finite subdomain of the v1 byte grammar. Each count is four
  // big-endian bytes, each field is count + payload, and each sequence is
  // count + fields. A deterministic left inverse proves injectivity on
  // canonical encodings; the census tests the model, not production code.
  const domain = "atto.incremental.decl-id.v1\0";
  const require = (ok, message) => { if (!ok) throw new Error(message); };
  const count = n => String.fromCharCode((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
  const field = (s, mutant) => (mutant === "no-field-length" ? "" : count(s.length)) + s;
  const seq = (s, mutant) => (mutant === "no-sequence-count" ? "" : count(s.length)) + s.map(x => field(x, mutant)).join("");
  const encode = (v, mutant = "") => domain + field(v[0], mutant) + (mutant === "no-tag" ? "" : v[1]) + field(v[2], mutant) + seq(v[3], mutant) + field(v[4], mutant) + field(v[5], mutant) + seq(v[6], mutant);
  function decode(s) {
    let p = 0;
    const take = n => { require(Number.isInteger(n) && n >= 0 && n <= s.length - p, "truncated"); const b = s.slice(p, p + n); p += n; return b; };
    const number = () => { const b = take(4); return b.charCodeAt(0) * 16777216 + b.charCodeAt(1) * 65536 + b.charCodeAt(2) * 256 + b.charCodeAt(3); };
    const value = () => { const n = number(); require(n > 0 && n <= 4096, "field bound"); return take(n); };
    const sequence = () => { const n = number(); require(n <= 128, "sequence bound"); return Array.from({length:n}, value); };
    require(take(domain.length) === domain, "domain");
    const pkg = value(), tag = take(1);
    require(tag === "N" || tag === "F", "tag");
    const result = [pkg, tag, value(), sequence(), value(), value(), sequence()];
    require(p === s.length && p <= 65536, "frame boundary");
    return result;
  }
  const atoms = ["a", "aa", "function", "method"];
  const sequences = [[], ...atoms.map(x => [x]), ...atoms.flatMap(x => atoms.map(y => [x,y]))];
  const seen = new Set(), mutants = ["no-tag","no-field-length","no-sequence-count"];
  const mutantMaps = mutants.map(() => new Map()), detected = new Set();
  let vectors = 0, roundtrips = 0, truncations = 0;
  let sampled = 0, prefixRejections = 0, headerRejections = 0;
  for (const pkg of ["p","q"]) for (const tag of ["N","F"])
  for (const scope of ["a.atto","b.atto"]) for (const enclosing of sequences)
  for (const kind of ["function","method"]) for (const name of ["a","aa","b","function","method"])
  for (const overload of sequences) {
    const v = [pkg,tag,scope,enclosing,kind,name,overload];
    const identity = JSON.stringify(v), bytes = encode(v);
    require(!seen.has(bytes),"baseline collision"); seen.add(bytes); vectors++;
    require(JSON.stringify(decode(bytes)) === identity,"left inverse"); roundtrips++;
    for (const invalid of [bytes.slice(0,-1), bytes + "\0"]) {
      let rejected = false; try { decode(invalid); } catch { rejected = true; }
      require(rejected,"boundary accepted"); truncations++;
    }
    // A canonical full-frame parser cannot accept any strict prefix or
    // nonempty extension of an encoding. Sample throughout the census.
    if ((vectors-1) % 257 === 0) {
      sampled++;
      function reject(s) {
        let rejected = false;
        try { decode(s); } catch { rejected = true; }
        require(rejected, "malformed prefix or header accepted");
      }
      for (let k=0;k<bytes.length;k++) {
        reject(bytes.slice(0,k)); prefixRejections++;
      }
      const pkgLengthAt=domain.length;
      const tagAt=pkgLengthAt+4+pkg.length;
      const enclosingCountAt=tagAt+1+4+scope.length;
      const replaceCount=(at,n)=>bytes.slice(0,at)+count(n)+bytes.slice(at+4);
      for(const n of [0,4097,0xffffffff]){
        reject(replaceCount(pkgLengthAt,n)); headerRejections++;
      }
      for(const n of [129,0xffffffff]){
        reject(replaceCount(enclosingCountAt,n)); headerRejections++;
      }
      reject(bytes.slice(0,tagAt)+"X"+bytes.slice(tagAt+1)); headerRejections++;
    }
    for (let i=0;i<mutants.length;i++) {
      if (detected.has(mutants[i])) continue;
      const encoded = encode(v,mutants[i]), old = mutantMaps[i].get(encoded);
      if (old !== undefined && old !== identity) { detected.add(mutants[i]); mutantMaps[i].clear(); }
      else mutantMaps[i].set(encoded,identity);
    }
  }
  require(vectors === 35280 && roundtrips === vectors && truncations === 2*vectors,"census size");
  require(detected.size === mutants.length,"surviving mutant");
  require(sampled === 138 && headerRejections === sampled*6 && prefixRejections > 0, "extended census size");
  return {vectors,roundtrips,boundaryRejections:truncations,mutantsDetected:detected.size,sampled,prefixRejections,headerRejections};
}

test('finite v1 framing left inverse and mutation controls', () => { console.log(framingModel()); });
