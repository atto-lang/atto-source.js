import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {compileProgramV2 as compile} from '../src/program-v2.mjs';

test('shared scalar callable registry',async()=>{
  const data=readFileSync(new URL('./callable-v1/cases.tsv',import.meta.url),'utf8');
  assert.equal(createHash('sha256').update(data).digest('hex'),
    '7d772745fec8af8e1830cf9ddd66a1d62684a30029e1924dc399cfdf798557ef');
  const refs=readFileSync(new URL('./callable-v1/refs.tsv',import.meta.url),'utf8');
  assert.equal(createHash('sha256').update(refs).digest('hex'),
    'c8e6d8a445d65283cf2b8aa624d9ca48863bd436334e2e995bb359f30a574ca6');
  const intrinsic=readFileSync(new URL('./callable-v1/intrinsics.tsv',import.meta.url),'utf8');
  assert.equal(createHash('sha256').update(intrinsic).digest('hex'),
    '97eab069e189c7f576e970e04195866b47ebc1c89e5987bc513759e7b511bbfc');
  const seen=new Set();
  for(const row of (data+refs+intrinsic).trimEnd().split('\n')){
    const [id,value,s]=row.split('\t');
    assert(!seen.has(id));seen.add(id);
    if(value==='reject')assert.throws(()=>compile(s),e=>e.name==='ProgramCompileError',id);
    else{
      const m=await import('data:text/javascript,'+encodeURIComponent(compile(s)));
      assert.equal(m.main(),BigInt(value),id);
    }
  }
  assert.equal(seen.size,160);
});

test('nominal and dotted zero calls stay independent of scoped metadata',async()=>{
  const pre='fnc get():int{return 3;} pub fnc main():int{return ';
  const m=await import('data:text/javascript,'+encodeURIComponent(compile(pre+'get.call();}')));
  assert.equal(m.main(),3n);
  assert.throws(()=>compile(pre+'get::call();}'),/E_INVOKE_ZERO/);
});
