import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
import {verifyGraphCell} from './fixtures/graph-cell-oracle.mjs';
test('compile fixed binary graph source and execute every output cell',{timeout:480000},async()=>{
 const bytes=await readFile(new URL('./fixtures/graph-cell.atto',import.meta.url));
 assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),'90cd680609dc5f4551a54f3cca4dec4aa0b4837e');
 const source=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
 const ir=compileToProgramIRV2(source);
 const generated=compileProgramV2(source);
 assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(ir))),generated);
 const ns=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(generated));
 assert.equal(typeof ns.graph_cell,'function');
 const result=verifyGraphCell(ns.graph_cell);
 assert.deepEqual(result,{binaryInputs:65536,cells:2097152,rejected:16});
 console.log('ATTO_COMPILED_GRAPH_CELL',JSON.stringify(result));
});
