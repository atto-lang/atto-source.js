import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const manifest=JSON.parse(readFileSync(new URL('../contracts/v1/final-esm-parity/cases.json',import.meta.url),'utf8'));
const PINNED=Object.freeze({
  "llvm.oresllm-precedence": "116c261c259f5d8753c3c827595243403f22045f",
  "llvm.oresllm-scalar-gradient": "fbd4877db8dc2edf8a02fb76ee738d24cb69f922",
  "llvm.oresllm-signed-product": "901337ede5e2a7652837ed3f513073c63edb887e",
  "llvm.oresllm-grouped-negative": "22e8926b292cc53effe40fe506c0216b89677af9",
  "llvm.oresllm-nested-precedence": "f3fda2718ea88e734b30df4d6c1012191cc3b77a",
  "llvm.oresllm-max-minus-one": "cc3d33b3f9c8643fe335001d1c6f6a777276d314",
  "llvm.oresllm-zero-product": "233b6e5f21ad016ea1c2e206a753f48340217824",
  "llvm.oresllm-nested-arithmetic": "cae0cd83d51f65d137aa500aa7b7040313e3de66",
  "llvm.oresllm-subtract-self": "d1b46d5ea8bedf5af1954bdfdff84d30ffdd7d6b",
  "llvm.oresllm-zero-add": "08b5752db0e4b40d81d0e3ba247ff11d0594be67",
  "llvm.oresllm-signed-subtract": "7797ff45062a684f0af0533beed3952d4899564b",
  "llvm.oresllm-left-associative": "0a65516453f36a8e26fd53a0ec7b179821717ceb",
  "llvm.oresllm-zero-times-max": "f0b1eafaefc2b58d64d2c70bc42accdf37e6c715",
  "llvm.oresllm-over-2pow53": "3fef943aa0adef685f888fcaa1506adbc03701f6",
  "llvm.oresllm-min-max-cancel": "452a4b56d1a13fe8be82b48f31a95cd564de1eab",
  "llvm.oresllm-near-square": "f49e393c7b0d6e2b324f8315294964936de9f265",
  "llvm.oresllm-over53-cancel": "919c6d0aee262ea506388c9ef636330334cb568c"
});
const MIN=-(1n<<63n),MAX=(1n<<63n)-1n;
function independent(c){
 if(c.kind==='llvm-canonical-source'){
  const bytes=Buffer.from(c.source,'utf8');
  assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),PINNED[c.id]);
  assert.equal(c.origin.blob_sha1,PINNED[c.id]);return {kind:'value',value:'42'};
 }
 const {operation,lhs,rhs}=c.oracle,a=BigInt(lhs),b=BigInt(rhs);
 assert.ok(a>=MIN&&a<=MAX&&b>=MIN&&b<=MAX);
 let n,expression;
 switch(operation){
  case 'add':n=a+b;expression='('+lhs+' + '+rhs+')';break;
  case 'subtract':n=a-b;expression='('+lhs+' - '+rhs+')';break;
  case 'multiply':n=a*b;expression='('+lhs+' * '+rhs+')';break;
  case 'remainder':n=b===0n?null:a%b;expression='Integer.rem('+lhs+','+rhs+')';break;
  case 'left-associative':n=a-b-1n;expression='(('+lhs+' - '+rhs+') - 1)';break;
  default:throw Error('unknown oracle operation');
 }
 assert.equal(c.source,'pub fnc main():int{return '+expression+';}');
 if(n===null)return {kind:'trap',code:'ORES_I64_DIVISION_BY_ZERO'};
 if(n<MIN||n>MAX||(operation==='left-associative'&&(a-b<MIN||a-b>MAX)))return {kind:'trap',code:'ORES_I64_OVERFLOW'};
 return {kind:'value',value:String(n)};
}
test('97 exact and generated source cases, checked IR and actual guest results',async()=>{
 assert.equal(manifest.reference.head_sha,'15bdd5cc48cf64387aee7e19f2926c253eb10e08');
 assert.equal(manifest.cases.length,97);
 assert.equal(new Set(manifest.cases.map(c=>c.id)).size,97);
 assert.equal(manifest.cases.filter(c=>c.kind==='llvm-canonical-source').length,17);
 for(const c of manifest.cases){
  const want=independent(c);assert.deepEqual(c.expected,want,c.id);
  const esm=compileProgramV2(c.source);assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(c.source)))),esm,c.id);
  const mod=await import('data:text/javascript,'+encodeURIComponent(esm));
  if(want.kind==='trap')assert.throws(()=>mod.main(),e=>e instanceof RangeError&&e.message.startsWith(want.code+':'),c.id);
  else assert.equal(mod.main(),BigInt(want.value),c.id);
 }
});
