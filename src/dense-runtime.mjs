// Statically linked into a guest module. References are offsets measured in
// eight-byte cells. Each header stores length, capacity and data offset.
export const runtime = `
export function instantiate(budget = 1048576) {
  if (!Number.isSafeInteger(budget) || budget < 0 || budget > 1048576)
    throw new RangeError("invalid byte budget");
  const memory = new ArrayBuffer(budget);
  const slots = Math.floor(budget / 8);
  const ints = new BigInt64Array(memory, 0, slots);
  const reals = new Float64Array(memory, 0, slots);
  const panic_code = {value:0};
  let top = 0;

  function fail(n) {
    panic_code.value = n;
    throw new Error("E_PANIC:" + n);
  }
  function checked(value) {
    if (value !== BigInt.asIntN(64,value)) fail(1);
    return value;
  }
  function reserve(count) {
    if (count < 0 || count > slots - top) fail(3);
    const start = top;
    top += count;
    return start;
  }
  function make(view,values) {
    const a = reserve(3 + values.length);
    ints[a] = ints[a+1] = BigInt(values.length);
    ints[a+2] = BigInt(a+3);
    view.set(values,a+3);
    return a;
  }
  function cell(a,i) {
    if (i < 0n || i >= ints[a]) fail(10);
    return Number(ints[a+2]+i);
  }
  function append(view,a,value) {
    const size = Number(ints[a]), capacity = Number(ints[a+1]);
    let data = Number(ints[a+2]);
    if (size === capacity) {
      const next = capacity ? capacity * 2 : 1;
      if (data + capacity === top) {
        reserve(next-capacity);
      } else {
        const dest = reserve(next);
        ints.copyWithin(dest,data,data+size);
        data = dest;
      }
      ints[a+1] = BigInt(next);
      ints[a+2] = BigInt(data);
    }
    view[data+size] = value;
    ints[a]++;
  }
  // Scalar lowerings of core.fp64_storage and alloc.arena. No storage
  // authority or host capability is obtained by calling either routine.
  function fits(length,budget) {
    return length>=0n && length<=1152921504606846975n && length*8n<=budget;
  }
  function indexFits(length,budget,index) {
    return index>=0n && index<length && fits(length,budget);
  }
  function advance(used,capacity,size,alignment) {
    if (used<0n || capacity<used || size<0n || alignment<=0n) return used;
    const mask=alignment-1n;
    if ((alignment & mask)!==0n || used>9223372036854775807n-mask) return used;
    const start=(used+mask)&(-alignment);
    return size>capacity-start ? used : start+size;
  }
`;
