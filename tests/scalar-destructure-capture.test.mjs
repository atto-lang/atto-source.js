import test from 'node:test';
import assert from 'node:assert/strict';
import {compileToIR,compileIR} from '../src/compiler.mjs';
const source=body=>'pub fnc main():int{'+body+'}';
async function run(body){const code=compileIR(compileToIR(source(body)));return (await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))).main();}
test('scalar tuple/record capture preserves kind and selected values',async()=>{
 for(const body of [
 'const t=(|20,22|);const (a,b) as r=t;return a+r[1];',
 'const s={a:20,b:22,c:9};const {a,b} as r=s;return a+r.b+r.c-9;',
 'const t=(|20,22|);const (a,b) as Record r=t;return r.a+b;',
 'const t=(||);const () as r=t;return 42;',
 'const Record s={};const {} as r=s;return 42;',
 ])assert.equal(await run(body),42n,body);
});
test('checked shape and binding policy reject before emission',()=>{
 for(const [body,error] of [
 ['const t=(|1,2|);const (a) as r=t;return 0;',/E_DESTRUCTURE_ARITY/],
 ['const t=(|1,2|);const (a,a) as r=t;return 0;',/E_DESTRUCTURE_DUPLICATE/],
 ['const t=(|1,2|);const (a,b) as a=t;return 0;',/E_DESTRUCTURE_DUPLICATE/],
 ['const t=(|1,2|);const {a,b} as r=t;return 0;',/E_DESTRUCTURE_KIND/],
 ['const t={a:1};const {b} as r=t;return 0;',/E_DESTRUCTURE_FIELD/],
 ['const t=(|1,2|);const (a,b) as Array r=t;return 0;',/E_DESTRUCTURE_CONVERSION_UNSUPPORTED/],
 ['const t=(|1,2|);const (a,let b) as r=t;return 0;',/E_DESTRUCTURE_POLICY_UNSUPPORTED/],
 ['const t=(|1,2|);const [a,b] as r=t;return 0;',/E_DESTRUCTURE_ARRAY_UNSUPPORTED/],
 ])assert.throws(()=>compileToIR(source(body)),error,body);
});

test('explicit brace-bar and paren-bar patterns preserve checked root captures',async()=>{
 for(const body of [
  'const r={|x=20,y=22|};const {|x,y|} as root=r;return x+root.y;',
  'const r={|x=20,y=22|};const {|y,x|} as root=r;return x+y;',
  'const t=(|20,22|);const (|x,y|) as root=t;return x+root[1];',
  'const t=(|42|);const (|x|) as root=t;return x;',
  'const r={||};const {||} as root=r;const s={|...root,x=42|};return s.x;',
  'const t=(||);const (||) as root=t;return 42;',
  'const r={|signal=(.),x=42|};const {|signal,x|} as root=r;return root.x;',
  'const t=(|(.),42|);const (|u,x|) as root=t;return x;',
 ])assert.equal(await run(body),42n,body);
});
test('explicit patterns enforce delimiter, source kind, arity and alias boundaries',()=>{
 for(const [body,error] of [
  ['const r={|x=5|};const {||} as root=r;return 0;',/E_DESTRUCTURE_ARITY/],
  ['const t=(|1,2|);const {|x,y|} as root=t;return 0;',/E_DESTRUCTURE_KIND/],
  ['const r={|x=1,y=2|};const (|x,y|) as root=r;return 0;',/E_DESTRUCTURE_KIND/],
  ['const r={|x=1|};const {|x,x|} as root=r;return 0;',/E_DESTRUCTURE_DUPLICATE/],
  ['const r={|x=1|};const {|x|} as x=r;return 0;',/E_DESTRUCTURE_DUPLICATE/],
  ['const r={|x=1|};const {|y|} as root=r;return 0;',/E_DESTRUCTURE_FIELD/],
  ['const r={|x=1|};const {|x} as root=r;return 0;',undefined],
  ['const t=(|1,2|);const (|x|) as root=t;return 0;',/E_DESTRUCTURE_ARITY/],
  ['const t=();const (||) as root=t;return 0;',/E_DESTRUCTURE_KIND/],
 ])assert.throws(()=>compileToIR(source(body)),error,body);
});

test('dot aggregate patterns preserve checked root alias semantics',async()=>{
 for(const body of [
 'const t=.(20,22);const .(a,b) as root=t;return a+root[1];',
 'const r=.{a=20,b=22};const .{a,b} as root=r;return a+root.b;',
 'const t=.();const .() as root=t;return 42;',
 'const r=.{};const .{} as root=r;return 42;',
 ])assert.equal(await run(body),42n,body);
 for(const body of [
 'const t=.(1,2);const .{a,b} as root=t;return 0;',
 'const r=.{a=1};const .(a) as root=r;return 0;',
 'const t=.(1,2);const . (a,b) as root=t;return 0;',
 ])assert.throws(()=>compileToIR(source(body)),undefined,body);
});
