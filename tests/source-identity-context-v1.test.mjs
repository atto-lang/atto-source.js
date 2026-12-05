import assert from 'node:assert/strict';
import test from 'node:test';
import { SourceIdentitySnapshot } from '../src/source-identity-context-v1.node.mjs';
import { SourceIdentityRegistry } from '../src/source-identity-registry-v1.node.mjs';
import { generateSourceIdentity as gen } from '../src/source-identity-v1.node.mjs';
const pkg='org.example/payments', path='src/pay.atto', routine='payments::process(int)';
function snapshot(source,offset,rt=routine,p=pkg,f=path) {
    const site={value:1}; return new SourceIdentitySnapshot(source,p,f,[[site,offset,rt]]).context(site);
}
test('snapshot-local admission and immutable enrollment',()=>{
    const snapshots=[],sites=[];
    for(let i=0;i<64;i++) {
        const entries=Array.from({length:16},(_,j)=>[{value:1},(i+j)%65,routine]);
        sites.push(entries.map(e=>e[0]));
        snapshots.push(new SourceIdentitySnapshot('x'.repeat(64),pkg,path,entries));
        entries.forEach(e=>e.fill(null)); entries.length=0;
    }
    let valid=0,foreign=0,forged=0;
    for(let i=0;i<64;i++) for(let j=0;j<16;j++) {
        const c=snapshots[i].context(sites[i][j]);
        assert.equal(c.column,(i+j)%65+1); assert.equal(c.forward(),c); valid++;
        assert.throws(()=>snapshots[i].context({value:1}),RangeError); forged++;
        for(let k=0;k<64;k++) if(k!==i) {
            assert.throws(()=>snapshots[i].context(sites[k][j]),RangeError); foreign++;
        }
    }
    assert.deepEqual([valid,foreign,forged],[1024,64512,1024]);
});
test('4096 source/child projections, exact dependencies, and canonical UUIDs',()=>{
    for(let line=1;line<=16;line++) for(let col=1;col<=16;col++) for(let child=0;child<16;child++) {
        const source='\r\n'.repeat(line-1)+'x'.repeat(col-1)+'expand! x()';
        const c=snapshot(source,(line-1)*2+col-1).child(child);
        assert.deepEqual([c.line,c.column],[line,col]);
        const r=new SourceIdentityRegistry(2,4096);
        assert.equal(c.admit(r,'trace-site',null).toString(),gen('trace-site',pkg,[path,routine,line,col,[child]]).toString());
        const expected=c.dependency('trace-site'); const copy=c.dependency('trace-site'); copy.fill(0);
        assert.deepEqual(c.dependency('trace-site'),expected);
        assert.notDeepEqual(c.child(0).dependency('trace-site'),expected);
    }
});
test('dependency projection distinguishes semantic change from irrelevant source edits',()=>{
    const base=snapshot('a😀\nexpand! x()',4), crlf=snapshot('a😀\r\nexpand! x()',5);
    assert.deepEqual(base.dependency('trace-site'),crlf.dependency('trace-site'));
    const moved=snapshot('a😀\n expand! x()',5);
    assert.notDeepEqual(base.dependency('trace-site'),moved.dependency('trace-site'));
    assert.deepEqual(base.dependency('trace-label','stable'),moved.dependency('trace-label','stable'));
    const renamed=snapshot('a😀\nexpand! x()',4,routine,pkg,'src/renamed.atto');
    assert.notDeepEqual(base.dependency('file'),renamed.dependency('file'));
    assert.notDeepEqual(base.dependency('trace-site'),renamed.dependency('trace-site'));
    assert.deepEqual(base.dependency('trace-label','stable'),renamed.dependency('trace-label','stable'));
    const otherPackage=snapshot('a😀\nexpand! x()',4,routine,'other',path);
    assert.notDeepEqual(base.dependency('trace-label','stable'),otherPackage.dependency('trace-label','stable'));
    const otherRoutine=snapshot('a😀\nexpand! x()',4,'other()',pkg,path);
    assert.notDeepEqual(base.dependency('trace-label','stable'),otherRoutine.dependency('trace-label','stable'));
    const r=new SourceIdentityRegistry(2,4096);
    base.admit(r,'trace-label','site1','stable');
    assert.throws(()=>moved.admit(r,'trace-label','site2','stable'),RangeError);
    assert.equal(r.size,1);
});
test('invalid sites, coordinates, missing routine and bounded child paths',()=>{
    const site={};
    for(const entries of [[[site,0,routine],[site,1,routine]],[[null,0,routine]],[[site,1,routine]],[[site,0,'']],[[site,0,undefined]]])
        assert.throws(()=>new SourceIdentitySnapshot('😀',pkg,path,entries),RangeError);
    assert.throws(()=>new SourceIdentitySnapshot('x',pkg,'/abs',[]),RangeError);
    const outer=snapshot('x',0,null);
    assert.equal(outer.fileName,'pay.atto'); assert.equal(outer.filePath,path);
    assert.equal(outer.admit(new SourceIdentityRegistry(1,4096),'file',null).toString(),gen('file',pkg,[path]).toString());
    for(const kind of ['routine','trace-site','trace-label']) assert.throws(()=>outer.dependency(kind),RangeError);
    for(const n of [-1,2**32,0.5,NaN]) assert.throws(()=>outer.child(n),RangeError);
    let c=outer; for(let i=0;i<128;i++) c=c.child(i); assert.throws(()=>c.child(0),RangeError);
    assert.throws(()=>new outer.constructor(null,pkg,path,routine,1,1,[]),RangeError);
});
