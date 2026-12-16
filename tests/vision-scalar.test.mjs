import test from 'node:test';
import assert from 'node:assert/strict';
import {compileAttoScalarV1,compileProgramIRV2,compileToProgramIRV2} from '../src/program-v2.mjs';
const source="pub fnc budget(int u,int n,int b): int {\n if b < 1 then return 0; fi\n if b > 2147483647 then return 0; fi\n if u < 0 then return 0; fi\n if u > b then return 0; fi\n if n < 1 then return 0; fi\n if n <= b-u then return 1; fi\n return 0;\n}\npub fnc overlap(int a,int b,int i,int t): int {\n if a < 1 then return 0; fi\n if a > 4194304 then return 0; fi\n if b < 1 then return 0; fi\n if b > 4194304 then return 0; fi\n if i < 0 then return 0; fi\n if i > a then return 0; fi\n if i > b then return 0; fi\n if t < 0 then return 0; fi\n if t > 100 then return 0; fi\n if i*100 > (a+b-i)*t then return 1; fi\n return 0;\n}\n";
const budget=(u,n,b)=>b>0n&&b<=2147483647n&&u>=0n&&n>0n&&u+n<=b;
const overlap=(a,b,i,t)=>a>0n&&a<=4194304n&&b>0n&&b<=4194304n&&i>=0n&&i<=a&&i<=b&&t>=0n&&t<=100n&&i*100n>(a+b-i)*t;
const edge=[-(1n<<63n),-1n,0n,1n,2n,50n,100n,101n,4194304n,4194305n,2147483647n,2147483648n,(1n<<63n)-1n];
test('actual emitted ESM and IR roundtrip bounded arithmetic',async()=>{
 const esm=compileAttoScalarV1(source);
 assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(source)))),esm);
 const guest=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
 let cases=0;
 for(const a of edge)for(const b of edge)for(const c of edge){
  assert.equal(guest.budget(a,b,c),BigInt(budget(a,b,c)));cases++;
  for(const d of edge){assert.equal(guest.overlap(a,b,c,d),BigInt(overlap(a,b,c,d)));cases++;}
 }
 assert.equal(cases,30758);
 assert.throws(()=>assert.equal(guest.budget(0n,1n,1n),0n),{code:'ERR_ASSERTION'});
 console.log('JS_VISION_ESM_PASS cases=30758 wrong_oracle=1');
});
