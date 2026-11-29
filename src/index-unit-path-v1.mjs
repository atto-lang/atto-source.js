// Host-only logical path admission. Match Rust's UTF-8 byte budget and
// control-character, separator and component rules; do not normalize Unicode.
export function validIndexUnitPath(s) {
  if (typeof s !== 'string' || !s.endsWith('.atto')) return false;
  let bytes = 0;
  for (const scalar of s) {
    const cp = scalar.codePointAt(0);
    if (cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f) ||
        (cp >= 0xd800 && cp <= 0xdfff) || cp === 0x3a || cp === 0x5c) return false;
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    if (bytes > 1024) return false;
  }
  return s.split('/').every(p => p !== '' && p !== '.' && p !== '..');
}
