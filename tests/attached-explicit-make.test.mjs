import test from 'node:test';
import assert from 'node:assert/strict';
import {compileAttachedStruct} from '../src/attached-struct-v1.mjs';
const decl = 'define struct Cell { int value; bool flag; } with { constructor(int n, bool b) { self.value=n; self.flag=b; } constructor(bool b, int n) { self.value=n; self.flag=b; } mtd read():int { return self.value; } }\n';
const source=body=>decl+'pub fnc main():int { '+body+' }';
let seq=0;
for(const [name,a,b] of [
  ['int-bool','val p = Cell(42,true); return p.read();','val p = make Cell(42,true); return p.read();'],
  ['bool-int','val p = Cell(true,42); return p.read();','val p = make Cell(true,42); return p.read();'],
  ['typed','val p: Cell = Cell(42,true); return p.read();','val p: Cell = make Cell(42,true); return p.read();'],
  ['replacement','let p = Cell(0,false); set p <- Cell(42,true); return p.read();','let p = Cell(0,false); set p <- make Cell(42,true); return p.read();'],
  ['contextual identifier','val make = Cell(0,false); val p = Cell(42,true); return p.read();','val make = Cell(0,false); val p = make Cell(42,true); return p.read();']
]) test('explicit make: '+name,async()=>{
  const expected=compileAttachedStruct(source(a)),actual=compileAttachedStruct(source(b));
  assert.equal(actual,expected);
  const guest=await import('data:text/javascript;base64,'+Buffer.from(actual).toString('base64')+'#'+(++seq));
  assert.equal(guest.main(),42n);
});
for(const [name,body,diagnostic] of [
  ['wrong type','val p = make Cell(true,false); return p.read();','constructor identity'],
  ['wrong arity','val p = make Cell(42); return p.read();','constructor identity'],
  ['unknown owner','val p = make Missing(42,true); return p.read();','unknown owner'],
  ['new is not make','val p = new Cell(42,true); return p.read();','reference construction'],
  ['copy is not construction','val p = copy! make Cell(42,true); return p.read();','copy operand'],
  ['fixed replacement','val p = Cell(0,false); set p <- make Cell(42,true); return p.read();','immutable or unknown binding']
]) test('explicit make rejects: '+name,()=>assert.throws(()=>compileAttachedStruct(source(body)),e=>e.message.includes('E_ATTACHED_STRUCT: '+diagnostic)));
test('make remains a legal nominal identifier',async()=>{
  const d=decl.replace('struct Cell','struct make');
  const esm=compileAttachedStruct(d+'pub fnc main():int { val p = make(42,true); return p.read(); }');
  const guest=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64')+'#'+(++seq));
  assert.equal(guest.main(),42n);
});

// Byte-identical positive source generator from Rust #1731 at 6aa3d2c4805af77452c3662e36fb39980a3096a8.
const positives = [];
const pairTypes = ['int','bool'];
const pairArgs = {int:'7', bool:'true'};
const signatures = pairTypes.flatMap((a,i)=>pairTypes.map((b,j)=>({a,b,marker:11+10*i+j})));
for (const reversed of [false,true]) {
    const ordered = reversed ? [...signatures].reverse() : signatures;
    const owner = 'define struct Pick { int marker; } with { ' +
        ordered.map(({a,b,marker})=>`constructor(${a} x, ${b} y, int p, int q, int r, int s) { self.marker = ${{11:'p',12:'q',21:'r',22:'s'}[marker]}; }`).join(' ') +
        ' mtd value(): int { return self.marker; } }';
    for (const {a,b,marker} of signatures) {
        for (const explicit of [false,true]) {
            const id = 'exact-pair-'+(reversed?'reverse':'forward')+'-'+a+'-'+b+'-'+(explicit?'make':'bare');
            const source = owner + '\npub fnc main(): int { let p = ' +
                (explicit?'make ':'') + 'Pick('+pairArgs[a]+','+pairArgs[b]+',11,12,21,22); return p.value(); }';
            positives.push([id,source,'',BigInt(marker)]);
        }
    }
}

for (const [id, source, , expected] of positives) test('shared Rust/JS '+id, async()=>{
  const esm=compileAttachedStruct(source);
  const guest=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64')+'#'+(++seq));
  assert.equal(guest.main(),expected);
});


// Mirror Rust #1731 and LLVM #1984's diagnostic-specific exact-pair rejection
// corpus. The JS frontend uses E_ATTACHED_STRUCT instead of E_TYPE.
const oneSignature = 'define struct Exact { int marker; } with { constructor(int x, bool b) { self.marker = x; } mtd value(): int { return self.marker; } }';
for (const [a,b] of [['int','int'],['bool','int'],['bool','bool']]) {
  for (const explicit of [false,true]) {
    const id = 'exact-pair-reject-'+a+'-'+b+'-'+(explicit?'make':'bare');
    const source = oneSignature+'\npub fnc main(): int { let p = '+(explicit?'make ':'')+'Exact('+pairArgs[a]+','+pairArgs[b]+'); return p.value(); }';
    test('shared Rust/LLVM/JS '+id,()=>assert.throws(()=>compileAttachedStruct(source),/E_ATTACHED_STRUCT: constructor identity/));
  }
}

// Constructor spelling, rebinding permission, and referent permission are
// independent. Replacement reads the old value before publication.
const compositionDecl = 'define struct Cell { int value; } with { constructor(int x) { self.value=x; } mtd read():int {return self.value;} mut mtd add(int x):void {self.value=self.value+x;} } define struct Other { int value; } with {constructor(int x){self.value=x;}}';
for (const kind of ['let','let mut','val','val mut']) {
  for (const explicit of [false,true]) {
    for (const replacement of [false,true]) {
      const form=explicit?'make Cell':'Cell';
      const body=kind+' p = '+form+'(40); '+(replacement?'set p <- '+form+'(p.read()+2); ':'')+'return p.read();';
      const source=compositionDecl+'\npub fnc main():int {'+body+'}';
      test('constructor binding composition '+[kind,explicit,replacement].join('/'),async()=>{
        if(replacement&&kind.startsWith('val')) {
          assert.throws(()=>compileAttachedStruct(source),/E_ATTACHED_STRUCT: immutable or unknown binding/);
          return;
        }
        const esm=compileAttachedStruct(source);
        assert.equal(esm,compileAttachedStruct(source));
        const guest=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64')+'#'+(++seq));
        for(let i=0;i<2;i++)assert.equal(guest.main(),replacement?42n:40n);
      });
    }
  }
}
for (const form of ['Cell','make Cell']) {
  const source=compositionDecl+'\npub fnc main():int {let p=Other(0);set p <- '+form+'(42);return 0;}';
  test('constructor replacement nominal rejection '+form,()=>assert.throws(()=>compileAttachedStruct(source),/E_ATTACHED_STRUCT: replacement nominal identity/));
}
