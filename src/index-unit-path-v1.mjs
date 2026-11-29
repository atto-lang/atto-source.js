// Host-only logical identity, not a filesystem path or physical filename.
// Match the canonical AttoIndex/Rust/Java/LLVM path contract without
// Unicode normalization. Fact stream size is bounded separately.
export function validIndexUnitPath(s) {
  if (typeof s !== 'string' || s.length === 0) return false;
  for (const scalar of s) {
    const cp = scalar.codePointAt(0);
    if (cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f) ||
        (cp >= 0xd800 && cp <= 0xdfff) || cp === 0x3a || cp === 0x5c) return false;
  }
  return s.split('/').every(p => p !== '' && p !== '.' && p !== '..');
}
