import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {compile} from '../src/compiler.mjs';
const bytes=readFileSync(new URL('./fixtures/transaction-reducer-scalar-v1.json',import.meta.url));
assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),'5aa0a6c7b9c5ef2e308024e3b65d48f2722ecac8');
const corpus=JSON.parse(bytes);
test('canonical scalar reducer: real compiler and emitted ESM',async()=>{
  assert.equal(corpus.rows.length,16);
  let executed=0;
  for(const row of corpus.rows) for(const [name,formula] of Object.entries(corpus.formulas)){
    const expr=formula.replace(/[a-z_]+/g,k=>{assert.ok(Object.hasOwn(row.inputs,k));return String(row.inputs[k]);});
    const source='pub fnc main(): int { return '+expr+'; }';
    const guest=await import('data:text/javascript,'+encodeURIComponent(compile(source)));
    assert.equal(guest.main(),BigInt(row.expected[name]),name+' '+JSON.stringify(row.inputs));
    executed++;
  }
  assert.equal(executed,64);
  console.log('PASS SCALAR_REDUCER_JS executed=64');
});

test('canonical reducer corpus covers all Boolean inputs and independent state invariants',()=>{
  const keys=new Set();
  const witnesses=[0,0,0,0];
  for(const row of corpus.rows){
    const {valid:v,seen:s,equal:e,funds:f}=row.inputs;
    assert.ok([v,s,e,f].every(x=>x===0||x===1));
    const key=[v,s,e,f].join('');
    assert.ok(!keys.has(key),'duplicate input '+key);
    keys.add(key);
    // Branching reference deliberately independent of the compiler formulas.
    const status=!v?0:s?(e?2:0):f?1:0;
    const commit=status===1?1:0;
    assert.deepEqual(row.expected,{
      status,revision_delta:commit,debit_after:2-commit,credit_after:commit
    });
    assert.equal(row.expected.debit_after+row.expected.credit_after,2);
    // Negative controls must distinguish omitted validity, funds and equality
    // checks, and a duplicate being incorrectly applied as a second commit.
    if((s?(e?2:0):f?1:0)!==status) witnesses[0]++;
    if((!v?0:s?(e?2:0):1)!==status) witnesses[1]++;
    if((!v?0:s?2:f?1:0)!==status) witnesses[2]++;
    if(s&&v&&e&&f){
      assert.equal(status,2);
      assert.equal(commit,0);
      witnesses[3]++;
    }
  }
  assert.equal(keys.size,16);
  assert.deepEqual(witnesses,[4,2,2,1]);
});
