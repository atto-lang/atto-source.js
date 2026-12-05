// Test-only host serialization, outside the emitted guest and hot path.
// No authentication: source/artifact/instance provenance is external.
export function encodeFrame(rows, ordinal) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 512 ||
      typeof ordinal !== 'bigint' || ordinal < 0n || ordinal > 0xffffffffffffffffn)
    throw new RangeError('call-count frame bounds');
  const bytes = new Uint8Array(24 + rows.length * 20);
  bytes.set([65,84,84,79,67,67,48,49]);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, rows.length, true);
  view.setBigUint64(16, ordinal, true);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i], fields = [r.site,r.entered,r.normal,r.exceptional];
    if (!fields.every(x => Number.isInteger(x) && x >= 0 && x <= 0xffffffff) ||
        r.site !== i + 1 || typeof r.saturated !== 'boolean')
      throw new RangeError('call-count row bounds');
    const sum = r.normal + r.exceptional, max = 0xffffffff;
    if (r.saturated ? r.entered !== max || sum < max ||
        (sum === max && r.normal !== max && r.exceptional !== max) : sum !== r.entered)
      throw new RangeError('call-count conservation');
    const offset = 24 + i * 20;
    fields.forEach((x,j) => view.setUint32(offset + 4*j,x,true));
    view.setUint8(offset + 16, Number(r.saturated));
  }
  return bytes;
}
