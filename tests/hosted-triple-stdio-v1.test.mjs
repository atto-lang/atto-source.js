import test from 'node:test';
import assert from 'node:assert/strict';
import {compileHostedDualStdioV1 as dual,compileHostedTripleStdioV1 as compile} from '../src/hosted-dual-stdio-v1.mjs';
import {DualStdioShutdown,TripleStdioShutdown} from '../src/dual-stdio-shutdown.mjs';
const source=body=>'pub fnc main(): int { '+body+' }';
const fixture=source('stdio.out.write_line("out"); stdio.meta.write_line("é"); process.stderr.write_line("err"); process.stdmeta.write_line("😀"); return 7;');
const load=async s=>import('data:text/javascript;base64,'+Buffer.from(compile(s)).toString('base64'));
const sinks=()=>{const got=[[],[],[]];return {got,ends:got.map(a=>({write:async s=>a.push(s),flush:async()=>{}}))};};
test('actual generated ESM guest routes both metadata aliases independently',async()=>{
 const {got,ends}=sinks(),h=new TripleStdioShutdown(...ends);
 const g=await load(fixture);const r=await g.main(h);await h.quiescence;
 assert.equal(r.exitCode,7);assert.equal(r.admissionFailure,null);assert.deepEqual(got,[['out\n'],['err\n'],['é\n','😀\n']]);
 assert.equal(compile(fixture),compile(fixture.replace('stdio.meta','process.stdmeta').replace('process.stderr','stdio.err')));
});
test('unconfigured metadata falls back to stderr in source order',async()=>{
 const {got,ends}=sinks(),h=new TripleStdioShutdown(ends[0],ends[1]);
 const r=await (await load(fixture)).main(h);await h.quiescence;
 assert.equal(r.exitCode,7);assert.equal(r.admissionFailure,null);assert.deepEqual(got,[['out\n'],['é\n','err\n','😀\n'],[]]);assert.strictEqual(r.stderr,r.stdmeta);
});
test('dual ABI rejects metadata, triple rejects wrong directions and ambiguous names',async()=>{
 assert.throws(()=>dual(fixture));
 for(const b of ['stdio.in.write_line("x");','process.meta.write_line("x");','stdio.stdmeta.write_line("x");','stdio.meta.read_line();','stdio.meta.write_line(4);','stdio.meta.write_line("a","b");','let int stdio=0; stdio.meta.write_line("x");','stdio.meta.write("x");'])
  assert.throws(()=>compile(source(b+' return 0;')));
 const {ends}=sinks();
 const g=await load(fixture);await assert.rejects(()=>g.main(new DualStdioShutdown(...ends.slice(0,2))),/descriptor capabilities/);
});
test('record and aggregate limits still apply to metadata',()=>{
 assert.doesNotThrow(()=>compile(source('stdio.meta.write_line("'+ 'x'.repeat(255)+'"); return 0;')));
 assert.throws(()=>compile(source('stdio.meta.write_line("'+ 'x'.repeat(256)+'"); return 0;')));
 assert.throws(()=>compile(source('stdio.meta.write_line("'+ 'x'.repeat(255)+'"); '.repeat(1)+Array.from({length:64},()=> 'stdio.meta.write_line("'+ 'x'.repeat(255)+'");').join('')+' return 0;')));
 assert.throws(()=>compile(source('stdio.meta.write_line("");'.repeat(1025)+' return 0;')));
});
