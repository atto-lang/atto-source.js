import assert from 'node:assert/strict';
import test from 'node:test';
import { SourceCoordinateIndex, MAX_SOURCE_UNITS } from '../src/source-identity-coordinate-v1.mjs';

test('7776 snapshots: canonical coordinate boundaries',()=>{
    const tokens=['a','é','\u0301','😀','\n','\r\n'];
    let valid=0,bad=0;
    for(let n=0;n<7776;n++) {
        let v=n; const seq=Array.from({length:5},()=>{const t=tokens[v%6];v=Math.floor(v/6);return t;});
        const index=new SourceCoordinateIndex(seq.join(''));
        let offset=0,line=1,column=1;
        for(const t of seq) {
            assert.deepEqual(index.at(offset),[line,column]); valid++;
            for(let i=1;i<t.length;i++){assert.throws(()=>index.at(offset+i),RangeError);bad++;}
            offset+=t.length;
            if(t==='\n'||t==='\r\n'){line++;column=1;}else column++;
        }
        assert.deepEqual(index.at(offset),[line,column]);valid++;
    }
    assert.deepEqual([valid,bad],[46656,12960]);
});
test('source and offset bounds; 100000 indexed queries',()=>{
    for(const source of [null,'\r','\ud800','\udc00','a\rb','x'.repeat(MAX_SOURCE_UNITS+1)])
        assert.throws(()=>new SourceCoordinateIndex(source),RangeError);
    const empty=new SourceCoordinateIndex(''); assert.deepEqual(empty.at(0),[1,1]);
    for(const offset of [-1,1,0.5,NaN,'0']) assert.throws(()=>empty.at(offset),RangeError);
    const source='a😀\r\n'.repeat(200000), index=new SourceCoordinateIndex(source);
    for(let i=0;i<100000;i++) {
        const row=(i*7919)%200000;
        assert.deepEqual(index.at(row*5+3),[row+1,3]);
    }
    assert.deepEqual(index.at(source.length),[200001,1]);
});
