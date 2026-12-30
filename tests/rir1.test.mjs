import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {lowerRir1} from '../src/rir1.mjs';
import {ReversibleScalarTurnV1} from '../src/reversible-scalar-turn-v1.mjs';

const build = body => lowerRir1(Buffer.from('RIR1\n'+body));
test('reject destructive, malformed and oversized programs',()=>{
  for(const s of ['', 'a00\n','s43\n','w11\n','x10','a01\r\n','m01\n','a01\n'.repeat(257)])
    assert.throws(()=>build(s));
  assert.ok(build('a01\n'.repeat(256)));
});
test('static module, modular boundaries, actor commit and undo',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'rir1-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const {certificate,module}=build('a01\ns20\nx32\nw03\n');
  assert.equal(certificate,'INV1\nw03\nx32\na20\ns01\n');
  const file=join(dir,'step.mjs');
  writeFileSync(file,module);
  const {forward,inverse}=await import(pathToFileURL(file));
  const max=(1n<<64n)-1n;
  const r=new BigUint64Array([max,2n,0n,5n]);
  const start=r.slice();
  forward(r);
  assert.deepEqual([...r],[max-5n,2n,max,1n]);
  inverse(r);
  assert.deepEqual(r,start);
  const actor=new ReversibleScalarTurnV1(7n,2,4);
  const local=new BigUint64Array([actor.value,2n,3n,1n]);
  forward(local);
  const candidate=BigInt.asIntN(64,local[0]);
  assert.equal(actor.apply(1n,0n,'commit',candidate).status,'ok');
  assert.equal(actor.apply(2n,0n,'undo',1n).status,'conflict');
  assert.equal(actor.apply(2n,1n,'undo',1n).value,7n);
  assert.equal(actor.apply(3n,2n,'redo',1n).value,candidate);
  inverse(local);
  assert.deepEqual([...local],[7n,2n,3n,1n]);
});
