import test from 'node:test';
import assert from 'node:assert/strict';
import {compileToProgramIRV2,compileProgramV2,ProgramCompileError} from '../src/program-v2.mjs';

// Exercise the production source lexer/parser, not the host region model.
// Every direct return origin must match the declared pointee and region.
// This profile still has no typed borrow-result guest ABI.
test('source shared-return signatures exhaust all two-type/two-region origin assignments',()=>{
  const types=['T','U'],regions=['a','b'],names=['first','second','third'];
  const combinations=types.flatMap(t=>regions.map(r=>[t,r]));
  const borrow=([t,r])=>'Borrow<'+t+', lt='+r+'>';
  const same=(a,b)=>a[0]===b[0]&&a[1]===b[1];
  const compilers=[compileToProgramIRV2,compileProgramV2];
  let cases=0,calls=0,justified=0,invalid=0;
  for(const a of combinations)for(const b of combinations)for(const c of combinations)
  for(const result of combinations)for(let x=0;x<3;x++)for(let y=0;y<3;y++){
    const inputs=[a,b,c];
    const expected=same(inputs[x],result)&&same(inputs[y],result)
      ?'E_LIFETIME_GUEST_UNSUPPORTED':'E_LIFETIME';
    const signature='fnc choose<T, U, lt! a, lt! b>(bool flag, '+
      inputs.map((v,i)=>borrow(v)+' '+names[i]).join(', ')+'): '+borrow(result)+
      ' { if flag { return '+names[x]+'; } return '+names[y]+'; }';
    const source=signature+' pub fnc main(): int { return 42; }';
    for(const compile of compilers){
      assert.throws(()=>compile(source),e=>e instanceof ProgramCompileError&&e.code===expected,
        JSON.stringify({a,b,c,result,x,y,expected}));
      calls++;
    }
    cases++;
    if(expected==='E_LIFETIME')invalid++;else justified++;
  }
  assert.equal(cases,2304);assert.equal(calls,4608);
  assert.equal(justified,288);assert.equal(invalid,2016);
  console.log('SOURCE_SHARED_RETURN_EXHAUSTIVE_PASS cases='+cases+' entrypoints='+calls+
    ' justified_but_unsupported='+justified+' invalid='+invalid);
});

test('ordinary checked scalar copies still execute and preserve emitted IR',async()=>{
  for(const op of ['copy!','copy!!'])for(const value of ['0','1','(-1)','9223372036854775807','(-9223372036854775808)']){
    const plain='pub fnc main(): int { return '+value+'; }';
    const copied='pub fnc main(): int { return '+op+' ('+value+'); }';
    const a=compileProgramV2(plain),b=compileProgramV2(copied);
    assert.equal(b,a);
    assert.deepEqual(compileToProgramIRV2(copied),compileToProgramIRV2(plain));
    const guest=await import('data:text/javascript;base64,'+Buffer.from(b).toString('base64'));
    assert.equal(guest.main(),BigInt(value.replace(/[()]/g,'')));
  }
});
