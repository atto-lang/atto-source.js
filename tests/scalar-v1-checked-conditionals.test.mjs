import test from 'node:test';
import assert from 'node:assert/strict';
import {compileAttoScalarV1,compileToAttoScalarIRV1} from '../src/atto-scalar-v1.mjs';
import {compileProgramV2,compileProgramIRV2} from '../src/program-v2.mjs';
const guest=async source=>{
  const esm=compileAttoScalarV1(source);
  assert.equal(esm,compileProgramV2(source));
  assert.equal(esm,compileProgramIRV2(JSON.parse(JSON.stringify(compileToAttoScalarIRV1(source)))));
  return import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
};
const lo=-(1n<<63n),hi=(1n<<63n)-1n;
const values=[lo,lo+1n,-1000000n,-1n,0n,1n,1000000n,hi-1n,hi];
const lit=n=>n===lo?'(-9223372036854775807 - 1)':'('+n+')';
const prefix=`pub fnc status(int a,int b,int op,int same): int {
    if same eq 0 { return 2; }
    if op eq 0 {
        if b > 0 { if a > 9223372036854775807 - b { return 1; } }
        if b < 0 { if a < (-9223372036854775807 - 1) - b { return 1; } }
    } else {
        if b > 0 { if a < (-9223372036854775807 - 1) + b { return 1; } }
        if b < 0 { if a > 9223372036854775807 + b { return 1; } }
    }
    return 0;
}
pub fnc checked_value(int a,int b,int op,int same): int {
    if status(a,b,op,same) eq 0 {
        if op eq 0 { return a + b; }
        return a - b;
    }
    return 0;
}
`;

test('all 18 checked-money guests agree with independent widened arithmetic',async()=>{
    const census=[0,0,0];let comparisons=0,programs=0;
    for(const op of [0,1]) for(const a of values){
        let main='pub fnc main(): int {\n';
        for(const b of values) for(const same of [0,1]){
            const exact=op===0?a+b:a-b;
            const status=same===0?2:exact<lo||exact>hi?1:0;
            const value=status===0?exact:0n;
            census[status]++;
            const args=[lit(a),lit(b),op,same].join(',');
            main+='if (status('+args+') eq '+status+') eq false { return 1; }\n';
            main+='if (checked_value('+args+') eq '+lit(value)+') eq false { return 2; }\n';
            comparisons+=2;
        }
        const source=prefix+main+'return 0;\n}\n';
        assert.equal((await guest(source)).main(),0n);
        programs++;
    }
    assert.equal(programs,18);assert.equal(comparisons,648);assert.deepEqual(census,[121,41,162]);
});
test('only selected branch executes checked arithmetic',async()=>{
    const source='pub fnc f(int x): int { if x eq 0 { return 42; } return 9223372036854775807 + x; }';
    const g=await guest(source);
    assert.equal(g.f(0n),42n);assert.equal(g.f(-1n),9223372036854775806n);
    assert.throws(()=>g.f(1n),/OVERFLOW/);
});
test('profile remains fail closed for unsupported signature and branch contents',()=>{
    for(const source of [
      'pub fnc main(bool x): int { if x { return 1; } return 0; }',
      'pub fnc main(): int { if 1 eq 1 { return 42; } if "a" eq "a" { return 0; } return 1; }',
      'pub fnc main(): int { if 1 eq 1 { return 42; } return missing; }'
    ]) assert.throws(()=>compileAttoScalarV1(source),/error: program/);
});

test('checked ternary selects exactly one branch in the scalar candidate',async()=>{
    const source='pub fnc f(int x):int{return x eq 0 ? 42 : 9223372036854775807 + x;}';
    const g=await guest(source);
    assert.equal(g.f(0n),42n);
    assert.equal(g.f(-1n),9223372036854775806n);
    assert.throws(()=>g.f(1n),/OVERFLOW/);
    for(const [expression,expected] of [['true ? 1 : 2',1n],['false ? 1 : 2',2n]]){
      const m=await guest('pub fnc main():int{return '+expression+';}');
      assert.equal(m.main(),expected);
    }
});
test('dead ternary arms still require checked types and profile admission',()=>{
    for(const expression of ['true ? 42 : missing','true ? 42 : false','1 ? 42 : 0'])
      assert.throws(()=>compileAttoScalarV1('pub fnc main():int{return '+expression+';}'),/error: program/,expression);
});
