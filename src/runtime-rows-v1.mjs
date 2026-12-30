const safeInteger = Number.isSafeInteger;
const freeze = Object.freeze;

// Actor-private row admission. No per-operation history or row handle allocation.
export class RuntimeRowsV1 {
  #capacity;
  #length;
  constructor(capacity, initialLength = capacity) {
    if (!safeInteger(capacity) || capacity <= 0 || !safeInteger(initialLength) ||
        initialLength < 0 || initialLength > capacity)
      throw new RangeError("invalid initialized row geometry");
    this.#capacity = capacity;
    this.#length = initialLength === 0 ? 0 : initialLength;
  }
  get capacity(){return this.#capacity;}
  get length(){return this.#length;}
  checkRow(row){
    if (!safeInteger(row) || row < 0 || row >= this.#length)
      throw new RangeError("mixed row outside initialized length");
  }
  append(){
    if (this.#length >= this.#capacity)
      throw new RangeError("runtime row capacity exceeded");
    return this.#length++;
  }
}
freeze(RuntimeRowsV1.prototype);
