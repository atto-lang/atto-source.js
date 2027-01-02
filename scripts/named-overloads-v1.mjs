// node scripts/named-overloads-v1.mjs <path to owner attachment, empty shape, named, option or generic overload JSON>
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {compileAttachedStruct} from '../src/attached-struct-v1.mjs';

assert.equal(process.argv.length,3,'expected shared contract path');
const raw=readFileSync(process.argv[2]);
const pinned=new Map([
    ['0fa040f4dd8ef00b28292557a0313c773bcf7b66d77e1eb2546f4987ff64ebb9', ['struct-owner-attachments-v1',9,6]],
  ['1b50aa41d42b6918147d11c55dd2ccb123725a8e02cd733dfaaa1ac581c81d35',['struct-empty-shapes-v1',8,9]],
  ['c9f64440298c42154bc3e0ed5a88e01b589abfa898658b167f32b1c9b7e74ac9',['struct-generic-overloads-v1',7,6]],
  ['6c4fb9f00e52b7322347efbadab8e489c51938b5957e0065bffa341a137def38',['struct-named-overloads-v1',26,20]],
  ['90b92b44b17f5f00af1b1f35134c09004c5c25fb9ccf62ef2dac68cf90e0809e',['struct-option-overloads-v1',17,7]]
]);
const pin=pinned.get(createHash('sha256').update(raw).digest('hex'));
assert.ok(pin,'contract identity');
const {schema_version,profile,cases}=JSON.parse(raw);
assert.equal(schema_version,1);
assert.equal(profile,pin[0]);
assert.equal(cases.length,pin[1]+pin[2]);
assert.equal(new Set(cases.map(c=>c.id)).size,cases.length);
let executed=0,rejected=0;
for(const {source,id,expect,result,reason} of cases){
  const compile=()=>compileAttachedStruct(source,{omissionDefaults:true,genericOverloads:profile==='struct-generic-overloads-v1'});
  if(expect==='reject'){
    assert.ok(reason,id);
    const diagnostic=reason==='missing argument'?/missing argument|missing required parameter/:null;
    assert.throws(compile,e=>e.message.startsWith('E_ATTACHED_STRUCT:')&&
      (diagnostic?diagnostic.test(e.message):e.message.includes(reason)),id);
    rejected++;
  }else{
    assert.equal(expect,'return');
    const code=compile();
    assert.equal(code,compile(),id);
    const guest=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64')+'#'+id);
    assert.equal(guest.main(),BigInt(result),id);
    executed++;
  }
}
assert.deepEqual([executed,rejected],pin.slice(1));
console.log(profile,{executed,rejected});
