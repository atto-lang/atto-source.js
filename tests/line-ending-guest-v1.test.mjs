import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {compile,CompileError} from '../src/compiler.mjs';
import {compileProgramV2,ProgramCompileError} from '../src/program-v2.mjs';

test('shared line-ending corpus executes real scalar and program-v2 ESM',async t=>{
  const bytes=readFileSync(new URL('../contracts/conformance/line-ending-guest-v1.json',import.meta.url));
  assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),'8502f060767c510d3552545a8110489fc63c76dc');
  const corpus=JSON.parse(bytes);
  assert.equal(corpus.schema,'atto-line-ending-guest-v1');
  assert.equal(corpus.status,'TEST_PLAN_NOT_EXECUTED');
  assert.equal(corpus.cases.length,12);
  assert.equal(new Set(corpus.cases.map(c=>c.id)).size,12);
  let positive=0,negative=0;
  for(const c of corpus.cases){
    assert.match(c.id,/^[a-z-]+$/);
    assert.match(c.sourceHex,/^(?:[0-7][0-9a-f])+$/);
    const source=Buffer.from(c.sourceHex,'hex').toString('ascii');
    for(const [name,entry,ErrorType] of [['scalar',compile,CompileError],['program-v2',compileProgramV2,ProgramCompileError]]){
      await t.test(name+'/'+c.id,async()=>{
        if(c.expected.kind==='return'){
          assert.equal(c.expected.value,42);
          const esm=entry(source);
          const guest=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
          assert.equal(guest.main(),42n);
          positive++;
        }else{
          assert.deepEqual(c.expected,{kind:'reject',phase:'compile'});
          assert.throws(()=>entry(source),e=>e instanceof ErrorType&&/unterminated comment/i.test(e.message));
          negative++;
        }
      });
    }
  }
  assert.equal(positive,18);
  assert.equal(negative,6);
  console.log('JS_LINE_ENDING_GUESTS positive=18 negative=6');
});
