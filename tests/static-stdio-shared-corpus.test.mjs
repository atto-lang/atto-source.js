import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const opt={stdout:true};
const wrap=body=>'pub fnc main(): int { '+body+' return 7; }';
const hex=s=>Buffer.from(s,'utf8').toString('hex');
async function execute(source){
  const ir=compileToProgramIRV2(source,opt);
  const code=compileProgramV2(source,opt);
  assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(ir)),opt),code);
  assert.throws(()=>compileProgramIRV2(ir),/E_STDOUT_PROFILE/);
  const guest=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
  const records=[];
  assert.equal(guest.main(s=>{records.push(s);}),7n);
  assert.throws(()=>guest.main(),/explicit stdout capability required/);
  return records;
}
test('shared spec literal corpus: exact compiled ESM records and negative admission',async()=>{
  const raw=await readFile(new URL('../contracts/stdio-shared-literal-v1.json',import.meta.url));
  assert.equal(createHash('sha1').update('blob '+raw.length+'\0').update(raw).digest('hex'),'5576bb41898bcad07854216ce9b06f91dc800c76');
  const corpus=JSON.parse(raw);
  assert.equal(corpus.status,'TARGET_VECTORS');
  assert.equal(corpus.positive.length,41);assert.equal(corpus.negative.length,3);
  let count=0;
  for(const v of corpus.positive){
    const actual=(await execute(v.source)).map(hex);
    assert.deepEqual(actual,v.record_utf8_hex,v.id);
    assert.equal(actual.join(''),v.stdout_utf8_hex,v.id);
    assert.equal(actual.length,v.nonempty_records,v.id);
    assert.throws(()=>compileProgramV2(v.source),/E_STDOUT_PROFILE/);
    count+=actual.length;
  }
  for(const v of corpus.negative)assert.throws(()=>compileProgramV2(v.source,opt),v.id);
  assert.equal(count,121);
});
test('empty records still require capability; byte boundary is complete-record based',async()=>{
  assert.deepEqual(await execute(wrap('stdio.print();stdio.print("");stdio.out.write("");process.stdout.write("");')),[]);
  assert.deepEqual(await execute(wrap('stdio.print("'+ '😀'.repeat(64)+'");')),['😀'.repeat(64)]);
  assert.deepEqual(await execute(wrap('stdio.println("'+ 'a'.repeat(255)+'");')),['a'.repeat(255)+'\n']);
  for(const s of ['stdio.println("'+ 'a'.repeat(256)+'");','stdio.print("'+ '😀'.repeat(65)+'");','stdio.log("'+ 'é'.repeat(127)+'","a");','stdio.log("\\uD800");'])assert.throws(()=>compileProgramV2(wrap(s),opt),s);
  const guest=await import('data:text/javascript;base64,'+Buffer.from(compileProgramV2(wrap('stdio.print("a");stdio.println("b");'),opt)).toString('base64'));
  const seen=[];assert.throws(()=>guest.main(s=>{seen.push(s);throw Error('sink');}),/stdout capability failed/);assert.deepEqual(seen,['a']);
});
