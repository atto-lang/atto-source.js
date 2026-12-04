// Host-only bounded i64 Array. BigInt indices checked before Number conversion.
// One typed backing allocation. Serialized use, no backing reference escape.
export class BoundedArray {
  #cells=new BigInt64Array(31); #budget; #len=0; #cap=0; #base=0; #used=0;
  constructor(budget){this.#budget=budget;this.reset();}
  get size(){return this.#len;}
  get capacity(){return this.#cap;}
  get chargedBytes(){return this.#used*8;}
  #value(v){if(typeof v!=="bigint"||v<-(1n<<63n)||v>=(1n<<63n))throw new RangeError("i64 required");}
  add(v){
    this.#value(v);
    if(!this.#cap)return 12;
    if(this.#len===this.#cap){
      if(this.#cap===16)return 12;
      const next=this.#cap*2;
      if(this.#used+next>31||(this.#used+next)*8>this.#budget)return 12;
      this.#cells.copyWithin(this.#used,this.#base,this.#base+this.#len);
      this.#cells.fill(0n,this.#base,this.#base+this.#cap);
      this.#base=this.#used;this.#used+=next;this.#cap=next;
    }
    this.#cells[this.#base+this.#len++]=v;return 0;
  }
  #valid(i){return typeof i==="bigint"&&i>=0n&&i<BigInt(this.#len);}
  get(i){return this.#valid(i)?this.#cells[this.#base+Number(i)]:undefined;}
  set(i,v){if(!this.#valid(i))return 10;this.#value(v);this.#cells[this.#base+Number(i)]=v;return 0;}
  reset(){this.#cells.fill(0n);this.#len=this.#base=0;
    this.#cap=this.#used=Number(Number.isSafeInteger(this.#budget)&&this.#budget>=8&&this.#budget<=248);}
}
