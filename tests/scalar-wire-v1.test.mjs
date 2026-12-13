// HOST_ONLY scalar interchange contract, not native FFI or compiler admission.
import assert from 'node:assert/strict';
import { test } from 'node:test';
const EXP = 0x7ff0000000000000n;
const FRAC = 0x000fffffffffffffn;
const CANON = 0x7ff8000000000000n;
const MASK = 0xffffffffffffffffn;
function encodeF64Bits(bits) {
    assert.equal(typeof bits, 'bigint');
    assert.ok(bits >= 0n && bits <= MASK);
    const normalized = (bits & EXP) === EXP && (bits & FRAC) !== 0n ? CANON : bits;
    const out = Buffer.alloc(8);
    out.writeBigUInt64LE(normalized);
    return out;
}
function decodeF64Bits(bytes) {
    assert.ok(Buffer.isBuffer(bytes) && bytes.length === 8);
    const bits = bytes.readBigUInt64LE();
    assert.ok(encodeF64Bits(bits).equals(bytes)); // strict canonical interchange
    return bits;
}
function decodeBool(bytes) {
    assert.ok(Buffer.isBuffer(bytes) && bytes.length === 1 && bytes[0] <= 1);
    return bytes[0] === 1;
}
test('all 256 one-byte Boolean encodings', () => {
    for (let i=0;i<256;i++) {
        const b=Buffer.from([i]);
        if(i<=1) assert.equal(decodeBool(b),i===1);
        else assert.throws(()=>decodeBool(b));
    }
    assert.throws(()=>decodeBool(Buffer.alloc(0)));
    assert.throws(()=>decodeBool(Buffer.alloc(2)));
});
test('all exponent fields, both signs, representative fraction patterns', () => {
    const fractions=[0n,1n,2n,(1n<<51n)-1n,1n<<51n,(1n<<51n)+1n,FRAC];
    let count=0, normalized=0, rejected=0;
    for(const sign of [0n,1n<<63n]) for(let e=0;e<2048;e++) for(const f of fractions) {
        const bits=sign|(BigInt(e)<<52n)|f;
        const want=e===2047 && f!==0n?CANON:bits;
        const b=encodeF64Bits(bits);
        assert.equal(b.readBigUInt64LE(),want);
        assert.equal(decodeF64Bits(b),want);
        assert.deepEqual(encodeF64Bits(want),b);
        const raw=Buffer.alloc(8);raw.writeBigUInt64LE(bits);
        if(bits!==want){assert.throws(()=>decodeF64Bits(raw));normalized++;rejected++;}
        else assert.equal(decodeF64Bits(raw),bits);
        count++;
    }
    assert.equal(count,28672);assert.equal(normalized,11);assert.equal(rejected,11);
    console.log(`HOST_ONLY f64_patterns=${count} normalized=${normalized} noncanonical_rejected=${rejected}`);
});
test('golden little-endian patterns and lengths', () => {
    for(const [bits,expected] of [[0n,'0000000000000000'],[1n<<63n,'0000000000000080'],[EXP,'000000000000f07f'],[EXP|(1n<<63n),'000000000000f0ff'],[CANON,'000000000000f87f'],[0x3ff0000000000000n,'000000000000f03f']]) {
        assert.equal(encodeF64Bits(bits).toString('hex'),expected);
    }
    for(let n=0;n<16;n++) if(n!==8) assert.throws(()=>decodeF64Bits(Buffer.alloc(n)));
    assert.throws(()=>encodeF64Bits(-1n));assert.throws(()=>encodeF64Bits(MASK+1n));
});
