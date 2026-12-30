import test from 'node:test';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const dir=new URL('./fixtures/time-index-storage-sizing-v1/',import.meta.url);
const parts=['kernels.atto','main-suffix.atto','vectors.json'].map(p=>readFileSync(new URL(p,dir)));
const pins=["b7199b4b467ec79c6eb74a25d7b4f79a948a2da1","d23353076a103c231a81f83e7ade4c266b5c2ba5","ea67ab9993576def455cddf0837c3b20a852f78c"];
for(let i=0;i<3;i++)assert.equal(createHash('sha1').update('blob '+parts[i].length+'\0').update(parts[i]).digest('hex'),pins[i]);
function oracle(fn,args){const [a,b,c]=args.map(BigInt);let result=null;if(fn==='fenwick_storage_bytes'){if(a>=0n&&a*8n<=b)result=a*8n;}else if(fn==='segment_storage_bytes'){let p=1n;while(p<a&&p<=1n<<62n)p*=2n;if(a===p&&p<=1n<<62n&&(p*2n-1n)*8n<=b)result=(p*2n-1n)*8n;}else if(fn==='tree_storage_offset'){if(a>=0n&&b>0n&&b<=a&&a*8n<=c)result=(b-1n)*8n;}else throw Error(fn);return result===null?null:String(result);}
const rows=JSON.parse(parts[2]);assert.equal(rows.length,34);for(const r of rows)assert.equal(oracle(r.fn,r.args),r.expected);assert.equal((parts[1].toString().match(/then return [0-9]+;/g)||[]).length,34);
test('compiled canonical storage sizing and independent differential',async()=>{const src=Buffer.concat(parts.slice(0,2)).toString('utf8'),code=compileProgramIRV2(compileToProgramIRV2(src));assert.equal(code,compileProgramV2(src));const m=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));assert.equal(m.main(),100n);let count=0;function check(fn,args){const expected=oracle(fn,args),v=m['time_'+fn](...args);assert.equal(v.kind,expected===null?'None':'Some');assert.equal(v.value,expected===null?null:BigInt(expected));count++;}for(let a=-1n;a<=32n;a++)for(let b=-1n;b<=256n;b++){check('fenwick_storage_bytes',[a,b]);check('segment_storage_bytes',[a,b]);for(const n of [0n,1n,a,a+1n])check('tree_storage_offset',[a,n,b]);}for(const r of rows)check(r.fn,r.args.map(BigInt));console.log('ATTO_STORAGE_SIZING_GUEST_PASS cases=34 backend=js differential='+count);});
