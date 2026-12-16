import {MixedLayoutGeometry} from "./mixed-layout-geometry.mjs";
import {RuntimeRowsV1} from "./runtime-rows-v1.mjs";

// Worker-private heterogeneous payloads. Neither the backing ArrayBuffer nor
// a live DataView/TypedArray is ever returned to guest or host callers.
const nativeInteger = Number.isInteger;
const nativeSafeInteger = Number.isSafeInteger;
const nativeFinite = Number.isFinite;
const NativeArray = Array;
const arrayPush = Array.prototype.push;
const NativeBuffer=ArrayBuffer;
const NativeDataView=DataView;
const NativeUint8Array=Uint8Array;
const getU32=DataView.prototype.getUint32;
const putU32=DataView.prototype.setUint32;
const getF64=DataView.prototype.getFloat64;
const putF64=DataView.prototype.setFloat64;
const getU8=DataView.prototype.getUint8;
const putU8=DataView.prototype.setUint8;
const fill=Uint8Array.prototype.fill;

export class WorkerMixedLayout {
  #geometry;
  #rows;
  #buffer;
  #view;
  #retired=false;

  constructor(options) {
    this.#geometry=new MixedLayoutGeometry(options);
    if(this.#geometry.rows===0 || this.#geometry.byteLength===0)
      throw new RangeError("actor store requires nonzero storage");
    // Fixed-row callers retain their original fully initialized semantics.
    // Opt-in append-only stores fence their uninitialized capacity tail.
    this.#rows=new RuntimeRowsV1(this.#geometry.rows,options?.initialLength);
    this.#buffer=new NativeBuffer(this.#geometry.byteLength);
    this.#view=new NativeDataView(this.#buffer);
  }
  get rows(){return this.#rows.length;}
  get capacity(){return this.#rows.capacity;}
  appendZeroedRow(){this.#live();return this.#rows.append();}
  get fields(){return this.#geometry.fields;}
  get layout(){return this.#geometry.layout;}
  get byteLength(){return this.#geometry.byteLength;}
  get payloadBytes(){return this.#geometry.payloadBytes;}
  get quotaProfile(){return this.#geometry.quotaProfile;}
  get chargedBytes(){return this.#geometry.chargedBytes;}
  get alignedReservationBytes(){return this.#geometry.alignedReservationBytes;}
  get retired(){return this.#retired;}

  #live(){if(this.#retired)throw new Error("mixed actor layout retired");}
  #checkRow(row){
    if (!nativeSafeInteger(row)||row<0||row>=this.#rows.capacity)
      throw new RangeError("mixed row/field out of bounds");
    this.#rows.checkRow(row);
  }
  address(row,field){this.#live();this.#checkRow(row);return this.#geometry.address(row,field);}

  read(row,field) {
    this.#live();
    this.#checkRow(row);
    const at=this.#geometry.offsetAt(row,field);
    switch(this.#geometry.typeOf(field)){
      case "u32":case "ref32":return getU32.call(this.#view,at,true);
      case "f64":return getF64.call(this.#view,at,true);
      case "bool": {
        const encoded=getU8.call(this.#view,at);
        if (encoded > 1) throw new RangeError("noncanonical bool byte in actor storage");
        return encoded === 1;
      }
      default:throw new Error("unsupported mixed scalar");
    }
  }

  write(row,field,value){
    this.#live();
    this.#checkRow(row);
    const at=this.#geometry.offsetAt(row,field);
    switch(this.#geometry.typeOf(field)){
      case "u32":case "ref32":
        if(!nativeInteger(value)||value<0||value>0xffffffff)
          throw new RangeError("u32/ref32 must be an unsigned 32-bit word");
        putU32.call(this.#view,at,value,true);return;
      case "f64":
        if(typeof value!=="number")throw new TypeError("f64 required");
        putF64.call(this.#view,at,value,true);return;
      case "bool":
        if(typeof value!=="boolean")throw new TypeError("bool required");
        putU8.call(this.#view,at,value?1:0);return;
      default:throw new Error("unsupported mixed scalar");
    }
  }

  // Numeric ECS-style kernel, without intermediate boxed row objects.
  integrate(positionField,velocityField,dt){
    this.#live();
    if(positionField===velocityField || !nativeFinite(dt) ||
       this.#geometry.typeOf(positionField)!=="f64" ||
       this.#geometry.typeOf(velocityField)!=="f64")
      throw new RangeError("integrate requires distinct f64 fields and finite dt");
    for(let row=0;row<this.rows;row++){
      const p=this.#geometry.offsetAt(row,positionField);
      const v=this.#geometry.offsetAt(row,velocityField);
      putF64.call(this.#view,p,
        getF64.call(this.#view,p,true)+getF64.call(this.#view,v,true)*dt,true);
    }
  }

  snapshot(field){
    this.#live();
    // Validate even when the initialized prefix is empty.
    this.#geometry.typeOf(field);
    const result=new NativeArray();
    for(let row=0;row<this.rows;row++)arrayPush.call(result,this.read(row,field));
    return result;
  }

  retire(){
    if(this.#retired)return;
    fill.call(new NativeUint8Array(this.#buffer),0);
    this.#retired=true;
    this.#view=null;
    this.#buffer=null;
  }
}
