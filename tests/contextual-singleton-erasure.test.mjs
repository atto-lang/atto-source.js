import test from 'node:test';
import assert from 'node:assert/strict';
import {compileToIR,compileIR} from '../src/compiler.mjs';
const source=b=>'pub fnc main():int{'+b+'}';
test('contextual singleton and grouped scalar erase to the same scalar program',async()=>{
  for(const value of ['0','1','42','-7','9223372036854775807','-9223372036854775808']){
    const baseline=compileIR(compileToIR(source('const scalar='+value+';return scalar;')));
    for(const body of [
      'const x=('+value+');return x;',
      'const Tuple t=('+value+');return t[0];',
      'const Tuple t=('+value+',);return t[0];',
      'const Tuple<infer T> t=(1);const Tuple<T> u=('+value+');return u[0];',
      'const x='+value+';const y=(x);return y;'
    ]){
      const code=compileIR(compileToIR(source(body)));
      assert.equal(code,baseline,body);
      const mod=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
      assert.equal(mod.main(),BigInt(value),body);
    }
  }
});
test('contextual shape and scalar projection fail closed',()=>{
  for(const body of ["const x=(42);return x[0];","const x=(42);const Tuple t=x;return 0;","const Tuple<infer T> t=(1,2);const Tuple<T> u=(42);return 0;","const Tuple<infer T> t=(1);const Tuple<T> u=(true);return 0;","const x=(missing);return 0;","const x=(42);const x=(1);return x;"])assert.throws(()=>compileToIR(source(body)),undefined,body);
});
