// Trusted host consumer only: not a guest import or console/stdio capability.
// No arbitrary object, coercion, getter, host callback, or heap handle is read.
// JS strings/BigInts are managed host allocations; not a zero-GC claim.
export const DEBUG_RENDER_LIMIT = 1198;
const U64_MAX = (1n << 64n) - 1n;
const U32_MAX = 0xffffffff;
const coordinate = n => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= U32_MAX;

export function renderDetachedDebug(epoch, site, kind, bits, line, column, path, expression) {
  if (typeof epoch !== 'bigint' || epoch <= 0n || epoch > U64_MAX ||
      typeof site !== 'number' || !Number.isInteger(site) || site < 0 || site >= 32 ||
      typeof bits !== 'bigint' || bits < 0n || bits > U64_MAX ||
      !coordinate(line) || !coordinate(column) ||
      typeof path !== 'string' || path.length < 1 || path.length > 127 ||
      typeof expression !== 'string' || expression.length > 511) return null;
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.' || segment === '..' || /[^A-Za-z0-9_.-]/.test(segment)) return null;
  }
  // Reject every non-ASCII-printable code unit, including trailing linefeeds.
  if (/[^\x20-\x7e]/.test(expression)) return null;
  let value;
  switch (kind) {
    case 1:
      if (!expression) return null;
      value = BigInt.asIntN(64, bits).toString(10);
      break;
    case 2:
      if (!expression || bits > 1n) return null;
      value = bits === 1n ? 'true' : 'false';
      break;
    case 3:
      if (expression || bits !== 0n) return null;
      return `[${path}:${line}:${column}]\n`;
    default: return null;
  }
  const rendered = `[${path}:${line}:${column}] ${expression.replaceAll('\\', '\\\\')} = ${value}\n`;
  return rendered.length <= DEBUG_RENDER_LIMIT ? rendered : null;
}
