import test from 'node:test';
import assert from 'node:assert/strict';
import {encodeActorIdentity as encode,decodeActorIdentity as decode,digestActorIdentity as digest} from '../src/actor-identity-v1.mjs';
const prefix='4f41494401000874656e616e742d610008636f6d6d65726365000d73686f7070696e675f63617274';
const id=key=>({tenant:'tenant-a',namespace:'commerce',actor_type:'shopping_cart',key});
const str=value=>({kind:'string',value});
const u=value=>({kind:'u64',value});
const i=value=>({kind:'i64',value});
const hex=b=>Buffer.from(b).toString('hex');
const rows=[
 [str('customer-42'),'01000b637573746f6d65722d3432','b2dbb6759eda51e096106dd0a0c9b87b29ba03d9df9008650152674bdd5f3498'],
 [str('42'),'0100023432','1a4e6991224f7939e602c91c0113550acedf6bb441a1209171cf3a7343da458e'],
 [u(42n),'03000000000000002a','3588df01b187f32728f05d87036dc448ff243fd17b5c9594637c67e25fd5c964'],
 [i(42n),'04000000000000002a','5db6a92294e8f188daaae2f0b055b893036d70071bdc6ffdb15fcde8e55bfbe5'],
 [u((1n<<64n)-1n),'03ffffffffffffffff','ebb534b26c900b0bddb9f4df0b25588c91eb622eeb0159ec44818a9bf03e6699'],
 [i(-(1n<<63n)),'048000000000000000','d1183e38e75d7e80bc9bc06f5f4eda88cfafbcdec52ff6da2838557428da6ef2'],
 [{kind:'uuid',value:'018f1234-5678-7abc-8def-0123456789ab'},'02018f123456787abc8def0123456789ab','ea414da43c09a49b26b08175733defaed92f14260d5f8c01bdf231a63716b890'],
 [{kind:'compound',items:[str('é'),u(42n),i(-1n)]},'0503010002c3a903000000000000002a04ffffffffffffffff','5c74527f74cd1c57bab1edffb2f93657f65592f313a44fda02ccf96fe275e927'],
 [str('\ufeffx'),'010004efbbbf78','fb9960999dcf996d1bba02d7a397f2daf5c27ec7e40a6fcda2c41ffe4124b8b2'],
 [str('😀'),'010004f09f9880','a21ee2e9d7b9b1326c344ced8c71f16f88adacd8aefcefdc4b2a97b27ff409b4']
];
for(const [k,suffix,hash] of rows)test(`golden ${suffix}`,async()=>{const x=id(k);const b=encode(x);assert.equal(hex(b),prefix+suffix);assert.equal(hex(await digest(x)),hash);assert.deepEqual(decode(b),x)});
test('10000 deterministic typed roundtrips',()=>{let n=1n;for(let j=0;j<10000;j++){n=BigInt.asUintN(64,n*6364136223846793005n+1n);let k=[str('key-'+n),u(n),i(BigInt.asIntN(64,n)),{kind:'compound',items:[str('\ufeff'+j),u(n),i(BigInt.asIntN(64,n))]},rows[6][0]][j%5];const x=id(k);assert.deepEqual(decode(encode(x)),x);assert.notDeepEqual(encode(id(u(n))),encode(id(i(BigInt.asIntN(64,n)))));}});
test('strict invalid input and wire rejection',()=>{let count=0;const reject=f=>{assert.throws(f,RangeError);count++};for(const k of [str(''),str('e\u0301'),str('\ud800'),str('\udc00'),str('x\0'),str('\x7f'),str('a'.repeat(257)),str('é'.repeat(129)),u(-1n),u(1n<<64n),i(1n<<63n),i(-(1n<<63n)-1n),{kind:'compound',items:[rows[7][0],str('x')]},{kind:'compound',items:Array(8).fill(str('a'.repeat(256)))}])reject(()=>encode(id(k)));const good=encode(id(rows[0][0]));for(let n=0;n<good.length;n++)reject(()=>decode(good.slice(0,n)));for(const suffix of ['010001ff','01000365cc81','ff'])reject(()=>decode(Buffer.from(prefix+suffix,'hex')));const version=good.slice();version[4]=2;reject(()=>decode(version));reject(()=>decode(Uint8Array.from([...good,0])));reject(()=>decode(new Uint8Array(1025)));console.log('negative cases:',count);});
test('whole identity budget at exact 1024 byte boundary',()=>{
 const x={tenant:'t'.repeat(128),namespace:'n'.repeat(128),actor_type:'a'.repeat(128),key:{kind:'compound',items:[str('x'.repeat(256)),str('y'.repeat(256)),str('z'.repeat(106))]}};
 const bytes=encode(x);assert.equal(bytes.length,1024);assert.deepEqual(decode(bytes),x);
 const tooLong={...x,key:{kind:'compound',items:[...x.key.items.slice(0,2),str('z'.repeat(107))]}};
 assert.throws(()=>encode(tooLong),RangeError);
 assert.throws(()=>decode(Uint8Array.from([...bytes,0])),RangeError);
});
