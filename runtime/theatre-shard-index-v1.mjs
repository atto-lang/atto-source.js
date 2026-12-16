// Candidate host routing projection, not identity or placement authority.
// Caller owns immutable ordinary Uint8Array input for the duration of the call.
// Intermediate remainder*256+octet is < 2^39, exact in binary64.
export function shard_index_v1(digest,shard_count) {
  if (!(digest instanceof Uint8Array) || digest.length !== 32 ||
      !Number.isInteger(shard_count) || shard_count < 1 || shard_count > 2147483647) {
    throw new RangeError("invalid shard routing input");
  }
  let remainder = 0;
  for (let i = 0; i < 32; i++) {
    remainder = (remainder * 256 + digest[i]) % shard_count;
  }
  return remainder;
}
