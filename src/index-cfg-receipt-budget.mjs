// Exact compact JSON string byte cost, separate from logical path admission.
export const CFG_RECEIPT_BYTE_LIMIT = 1_048_576;
export function fitsQuotedCfgUnit(unit, limit = CFG_RECEIPT_BYTE_LIMIT) {
  if (typeof unit !== 'string' || !Number.isSafeInteger(limit) ||
      limit < 2 || unit.length > limit - 2) return false;
  let remaining = limit - 2;
  for (const scalar of unit) {
    const cp = scalar.codePointAt(0);
    // JSON.stringify escapes lone surrogates, quotes, backslashes and C0 controls.
    const cost = cp <= 0x1f ? ([8, 9, 10, 12, 13].includes(cp) ? 2 : 6) :
      (cp >= 0xd800 && cp <= 0xdfff) ? 6 :
      (cp === 34 || cp === 92) ? 2 :
      cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
    if (cost > remaining) return false;
    remaining -= cost;
  }
  return true;
}
