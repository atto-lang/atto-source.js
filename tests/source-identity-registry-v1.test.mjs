import assert from 'node:assert/strict';
import test from 'node:test';
import { SourceIdentityRegistry } from '../src/source-identity-registry-v1.node.mjs';
import { encodeSourceIdentity as encode, generateSourceIdentity as generate } from '../src/source-identity-v1.node.mjs';
const P='pkg', R='routine';
const ops=[
    ['trace-label','site1',[R,'a']],
    ['trace-label','site2',[R,'a']],
    ['named',null,['b']],
    ['named',null,['c']],
    ['named',null,['d']],
    ['trace-label',null,[R,'a']],
];
const keys=[0,0,1,2,3,-1];
const costs=ops.map(([d,s,f])=>encode(d,P,f).length+(s===null?0:Buffer.byteLength(s)));
const expectedIds=ops.map(([d,s,f])=>generate(d,P,f).toString());
function apply(registry,op) { const [d,s,f]=ops[op]; return registry.admit(d,P,s,f).toString(); }
function rejected(registry,fn) {
    const before=[registry.size,registry.retainedPayloadBytes];
    assert.throws(fn,RangeError);
    assert.deepEqual([registry.size,registry.retainedPayloadBytes],before);
}
test('all 7776 five-operation histories against independent exact-SHA admission model',()=>{
    assert.equal(new Set(expectedIds).size,4);
    let admitted=0,denied=0;
    for(let h=0;h<7776;h++) {
        const registry=new SourceIdentityRegistry(2,4096), model=new Map();
        let v=h, bytes=0;
        for(let step=0;step<5;step++) {
            const op=v%6; v=Math.floor(v/6);
            const key=keys[op], old=model.get(key);
            const replay=old===op;
            if(key>=0 && (replay || (old===undefined && model.size<2))) {
                assert.equal(apply(registry,op),expectedIds[op]);
                if(!replay) { model.set(key,op); bytes+=costs[op]; }
                admitted++;
            } else { rejected(registry,()=>apply(registry,op)); denied++; }
            assert.equal(registry.size,model.size);
            assert.equal(registry.retainedPayloadBytes,bytes);
        }
    }
    assert.equal(admitted+denied,38880);
    console.log(`real SHA-256 histories: admitted=${admitted} rejected=${denied}`);
});
test('exact UTF-8 site accounting, replay, and rejected insertions',()=>{
    const f=[R,'a'], site='é😀', cost=encode('trace-label',P,f).length+6;
    const exact=new SourceIdentityRegistry(1,cost);
    const id=exact.admit('trace-label',P,site,f);
    const copy=id.bytes(); copy.fill(0);
    assert.equal(exact.admit('trace-label',P,site,f).toString(),id.toString());
    assert.equal(exact.retainedPayloadBytes,cost);
    rejected(exact,()=>exact.admit('trace-label',P,'other',f));
    rejected(exact,()=>exact.admit('named',P,null,['b']));
    const short=new SourceIdentityRegistry(2,cost-1);
    rejected(short,()=>short.admit('trace-label',P,site,f));
    for(const s of [null,'','\ud800',{},undefined]) rejected(short,()=>short.admit('trace-label',P,s,f));
    rejected(short,()=>short.admit('named',P,'unexpected',['b']));
    rejected(short,()=>short.admit('named',P,null,[1]));
    for(const [a,b] of [[0,1],[1,0],[1.5,1],[1,Infinity],[1,Number.MAX_SAFE_INTEGER+1]])
        assert.throws(()=>new SourceIdentityRegistry(a,b),RangeError);
});
test('1024 real SHA-256 admissions, replays, duplicate denials, and cap boundary',()=>{
    const registry=new SourceIdentityRegistry(1024,1<<20);
    let bytes=0;
    for(let i=0;i<1024;i++) {
        const f=[R,String(i)], site='site-'+i;
        const expected=generate('trace-label',P,f).toString();
        bytes+=encode('trace-label',P,f).length+Buffer.byteLength(site);
        assert.equal(registry.admit('trace-label',P,site,f).toString(),expected);
        assert.equal(registry.admit('trace-label',P,site,f).toString(),expected);
        rejected(registry,()=>registry.admit('trace-label',P,'different-site',f));
        assert.equal(registry.size,i+1);
        assert.equal(registry.retainedPayloadBytes,bytes);
    }
    rejected(registry,()=>registry.admit('named',P,null,['over-cap']));
});
