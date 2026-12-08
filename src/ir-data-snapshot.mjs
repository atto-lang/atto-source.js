// Host-side IR admission only: consume a bounded descriptor snapshot, not
// later reads of caller-controlled values. Proxy descriptor traps may execute;
// this is a data-format gate, not a hostile JavaScript sandbox.
export function snapshotIRData(input, fail, {maxNodes=300000,maxDepth=1024,requireEnumerableArrayElements=false}={}) {
  let budget=maxNodes;
  const active=new Set();
  function walk(value,depth,context) {
    if(--budget<0||depth>maxDepth)fail('expression complexity exceeded (IR snapshot)');
    if(value===null||typeof value!=='object')return value;
    if(active.has(value))fail('cyclic IR data');
    active.add(value);
    try {
      const array=Array.isArray(value),proto=Object.getPrototypeOf(value);
      if(array?proto!==Array.prototype:proto!==null&&proto!==Object.prototype)
        fail(context+': non-plain object');
      const keys=Reflect.ownKeys(value);
      if(keys.length>budget)fail('expression complexity exceeded (IR snapshot)');
      let output;
      if(array){
        const length=Object.getOwnPropertyDescriptor(value,'length')?.value;
        if(!Number.isSafeInteger(length)||length<0||length>budget)
          fail(context+': invalid array size');
        if(keys.length!==length+1||keys.some(k=>k!=='length'&&(typeof k!=='string'||!/^(?:0|[1-9][0-9]*)$/.test(k)||Number(k)>=length)))
          fail(context+': unexpected array properties');
        output=new Array(length);
        for(let i=0;i<length;i++){
          const d=Object.getOwnPropertyDescriptor(value,String(i));
          if(!d||!Object.hasOwn(d,'value')||(requireEnumerableArrayElements&&!d.enumerable))fail(context+': sparse or accessor array');
          output[i]=walk(d.value,depth+1,context);
        }
      }else{
        output=Object.create(null);
        for(const key of keys){
          if(typeof key!=='string')fail(context+': missing/extra fields');
          const d=Object.getOwnPropertyDescriptor(value,key);
          if(!d||!Object.hasOwn(d,'value'))fail(context+': accessor or missing field '+key);
          output[key]=walk(d.value,depth+1,key);
        }
      }
      return output;
    }finally{active.delete(value);}
  }
  return walk(input,0,'IR');
}
