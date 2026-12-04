import test from 'node:test';
import assert from 'node:assert/strict';
import {compileBoundedSequenceV1 as compile} from '../src/bounded-sequence-v1.mjs';

function source(n, op) {
  return 'fnc selector(): int {return 0;} pub fnc main(): void {val Array<int> slots = [' +
    Array(n).fill(0).join(',') + ']; val int index = selector(); '+op+' stdio.println(slots[0]); return;}';
}
test('emitted comparator network: exhaustive zero-one principle, lengths 1..16',()=>{
  let worlds=0;
  for(let n=1;n<=16;n++)for(const desc of [false,true]){
    const src=source(n,desc?'slots.sort_desc();':'Integer.sort(slots);');
    const esm=compile(src,{allowStdio:true});
    const lines=esm.split('\n').filter(line=>line.startsWith('if(c'));
    assert.equal(lines.length,n*(n-1)/2);
    const pairs=lines.map(line=>{
      const m=/^if\(c(\d+)([<>])c(\d+)\)\{const tmp=c\1;c\1=c\3;c\3=tmp;\}$/.exec(line);
      assert.ok(m,line);
      const a=Number(m[1]),b=Number(m[3]);
      assert.equal(b,a+1);assert.ok(a>=0&&b<n);assert.equal(m[2],desc?'<':'>');
      return [a,b];
    });
    for(let input=0;input<(1<<n);input++){
      let bits=input, ones=0;
      for(let j=0;j<n;j++)ones+=(input>>j)&1;
      for(const [a,b] of pairs){
        const x=(bits>>a)&1,y=(bits>>b)&1;
        if(desc?x<y:x>y)bits^=(1<<a)|(1<<b);
      }
      // Index zero is the low bit; expected output is independently constructed.
      const expected=desc?(1<<ones)-1:((1<<ones)-1)<<(n-ones);
      if(bits!==expected)assert.fail('network mismatch n='+n+' input='+input+' desc='+desc);
      worlds++;
    }
  }
  assert.equal(worlds,262140);
});
test('Heap32 sort explicitly rejects, scalar and existing storage access stay separate',()=>{
  for(const op of ['Integer.sort(slots);','slots.sort();','slots.sort_desc();']){
    assert.throws(()=>compile(source(3,op),{allowStdio:true,storage:'heap32'}),{code:'E_SEQUENCE_PROFILE'});
    assert.match(compile(source(3,op),{allowStdio:true}),/if\(c0[<>]c1\)/);
  }
  assert.match(compile(source(3,''),{allowStdio:true,storage:'heap32'}),/finally\{storage.release\(\);\}/);
});
