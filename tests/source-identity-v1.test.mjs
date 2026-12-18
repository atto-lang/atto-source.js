import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_PREIMAGE_BYTES, SourceUuid, encodeSourceIdentity as encode, generateSourceIdentity as gen } from '../src/source-identity-v1.node.mjs';
const P='org.example/payments', F='src/pay.atto', R='payments::process(int)';
const U=new SourceUuid(Buffer.from('00112233445586778899aabbccddeeff','hex'));
const vectors=[
    ['named',['payment-service'],'9fd6bb63-2df4-8bfb-b422-f118b04c466d'],
    ['named-ns',['ab','c'],'e231a104-7da9-8e91-aea8-28571a236324'],
    ['named-ns',['a','bc'],'62ed4e22-7529-8b95-bc01-af36ca9e4853'],
    ['file',[F],'573406fc-0622-813b-86d0-874dd2cabd15'],
    ['routine',[R],'b6cea729-7a41-822b-bc21-a4668d0d131e'],
    ['type',['payments::Payment'],'eda960af-0a78-8fb9-9ff6-612d60992bc6'],
    ['trace-site',[F,R,42,16,[]],'80c20539-e7e3-8dc8-a9e1-e2bf3320bc9c'],
    ['trace-site',[F,R,42,17,[]],'5897533f-9314-84a7-8deb-7cc698ae124d'],
    ['trace-site',[F,R,42,16,[0,1]],'5a47160c-140a-8c28-b170-799708f1f2d4'],
    ['trace-site-explicit',['pay.atto',U,F,42,16,[]],'0791b872-a10a-8fd9-91ac-4d52d77bf889'],
    ['trace-label',[R,'échec'],'6b183502-7e64-8369-80c1-2e0c50460a7e'],
    ['trace-label-explicit',['payments.process','payment-failed'],'af397159-6896-82f2-93f6-5e8b1c720966'],
    ['trace-label-file',['pay.atto',U,'payment-failed'],'2269e4e9-8cc0-8ba7-9435-2c5d6e0209fe'],
    ['trace-label',[R,'e\u0301chec'],'b1b27f51-7b6c-86d0-b48f-39d99f2850eb'],
];
test('14 shared UUID known answers, all ten domains',()=>{
    for(const [d,f,expected] of vectors) {
        const uuid=gen(d,P,f);
        assert.equal(uuid.toString(),expected);
        const bytes=uuid.bytes(); assert.equal(bytes[6]>>4,8); assert.equal(bytes[8]>>6,2);
        bytes.fill(0); assert.equal(uuid.toString(),expected);
    }
    assert.equal(new Set(vectors.map(v=>v[0])).size,10);
});
test('39 path controls and 12 additional field controls',()=>{
    for(const p of ['', '/a','a/','a//b','./a','a/./b','../a','a/../b','a\\b','C:/a','c:a','a\0b','a/\ud800']) {
        assert.throws(()=>encode('file',P,[p]),RangeError);
        assert.throws(()=>encode('trace-site',P,[p,R,42,16,[]]),RangeError);
        assert.throws(()=>encode('trace-site-explicit',P,['a',U,p,42,16,[]]),RangeError);
    }
    for(const [d,p,f] of [
        ['named','',['x']], ['named',P,['\ud800']], ['named',P,['']], ['named',P,[1]],
        ['named',P,[]], ['trace-site',P,[F,R,0,16,[]]], ['trace-site',P,[F,R,42,2**32,[]]],
        ['trace-site',P,[F,R,42,16,[2**32]]], ['named',P,['x'.repeat(MAX_PREIMAGE_BYTES)]],
        ['trace-label-file',P,['a',U.toString(),'b']], ['trace-label-file',P,['a',Object.create(SourceUuid.prototype),'b']],
        ['trace-site',P,[F,R,42,16,new Array(1)]],
    ]) assert.throws(()=>encode(d,p,f),RangeError);
});
test('4096 distinct framed preimages and deterministic UUID replay',()=>{
    const seen=new Set();
    for(let line=1;line<=16;line++) for(let col=1;col<=16;col++) for(let child=0;child<16;child++) {
        const f=[F,R,line,col,[child]], bytes=encode('trace-site',P,f).toString('hex');
        assert.equal(seen.has(bytes),false); seen.add(bytes);
        assert.equal(gen('trace-site',P,f).toString(),gen('trace-site',P,f).toString());
    }
    assert.equal(seen.size,4096);
});
test('exact preimage budget and UUID value ownership',()=>{
    const n=MAX_PREIMAGE_BYTES-18-4-5-4-Buffer.byteLength(P)-4;
    assert.equal(encode('named',P,['x'.repeat(n)]).length,MAX_PREIMAGE_BYTES);
    assert.throws(()=>encode('named',P,['x'.repeat(n+1)]),RangeError);
    const bytes=new Uint8Array(16); bytes[0]=42;
    const uuid=new SourceUuid(bytes); bytes[0]=0; assert.equal(uuid.bytes()[0],42);
});
