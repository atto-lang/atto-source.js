// HOST_ONLY: closed scalar ORESI v1 artifact reference, not package admission.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
const magic = Buffer.from([79,82,69,83,73,0,1]);
const fields = m => [m,'atto-llvm-1','llvm-aot-v1','ownership-strict-v1'];
function str(v) {
    const data = Buffer.from(v,'ascii');
    const size = Buffer.alloc(4); size.writeUInt32BE(data.length);
    return Buffer.concat([size,data]);
}
function encode(m) {
    assert.ok(m==='cart'||m==='tax');
    return Buffer.concat([magic,...fields(m).map(str),Buffer.from([0,0,0,2]),
        str(m),Buffer.from([0]),str(m),str(''),str(m),Buffer.from([1]),str('value'),str('():int')]);
}
const goldens = {
    cart:'953146f806df330f53c6c2eea071f69065ffe667c2bdb85198d86803396a061e',
    tax:'de69d621238e49e0fd4b4b76b68afda2c9172afc7136577ff3758bcef9f08c7c'
};
const digest = b => createHash('sha256').update(b).digest('hex');
test('independent encoding matches actual LLVM artifact fingerprints', () => {
    for(const m of ['cart','tax']) {
        const b=encode(m);
        assert.equal(digest(b),goldens[m]);
        assert.deepEqual(encode(m),b);
    }
    assert.notDeepEqual(encode('cart'),encode('tax'));
    assert.throws(()=>encode('other'));
});
