import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {compileToProgramIRV2,compileProgramIRV2,compileProgramV2} from '../src/program-v2.mjs';
const hashes={"restart":"78c5a8202cbd360bbd18959bf86bcc47a47097f3","clock":"283459214b3d0dfcf4ebfed7972693de96736bd5","dsp":"b1f809623e4528d4ae74c43dcd365b2e8ccac244","compute":"41d2d2996afd7da02b57ddccb6c80ab5baf4b462"};
async function guest(key){
  const bytes=await readFile(new URL('./vrtl-scalar/'+key+'.atto',import.meta.url));
  assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),hashes[key]);
  const source=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  const esm=compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(source))));
  assert.equal(esm,compileProgramV2(source));
  return import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
}
test('restart budget exact source and independent matrix',async()=>{
 const m=await guest('restart');assert.equal(m.restart_budget_fixture(),42n);
 let cases=0;
 for(let limit=1n;limit<=3n;limit++)for(let window=1n;window<=3n;window++)
 for(let start=0n;start<=3n;start++)for(let last=start;last<=4n;last++)
 for(let used=0n;used<=limit;used++)for(let now=0n;now<=7n;now++){
  const want=now<last?-2n:now>=start+window?1n:used===limit?-3n:used+1n;
  assert.equal(m.restart_budget_next(limit,window,start,last,used,now),want);cases++;
 }console.log('VRTL_JS restart cases='+cases);
});
test('virtual clock exact source and ordering matrix',async()=>{
 const m=await guest('clock');assert.equal(m.virtual_clock_fixture(),42n);
 let cases=0;
 for(let a=0n;a<5n;a++)for(let b=0n;b<5n;b++)for(let sa=1n;sa<5n;sa++)for(let sb=1n;sb<5n;sb++){
  const keys=[a*5n+sa,b*5n+sb];const want=keys[0]<keys[1]?1n:keys[0]>keys[1]?2n:0n;
  assert.equal(m.virtual_clock_order(a,sa,b,sb),want);cases++;
 }console.log('VRTL_JS clock cases='+cases);
});
test('compute exact source and independent signed oracle',async()=>{
 const m=await guest('compute');assert.equal(m.vrtl_compute_fixture(),42n);
 for(const a of [-32768n,-1n,0n,1n,32767n])for(const b of [-32768n,-1n,0n,1n,32767n]){
  const sum=a+b;assert.equal(m.vrtl_sat_add(a,b),sum<-32768n?-32768n:sum>32767n?32767n:sum);
  assert.equal(m.vrtl_dot_step(0n,0n,a,b),a*b);
 }
});
test('DSP exact source and independent signed division oracle',async()=>{
 const m=await guest('dsp');assert.equal(m.vrtl_dsp_fixture(),42n);
 let cases=0;
 for(const c of [1n,2n,3n,7n,127n,32768n,65535n,65536n])for(const q of [-32768n,-1n,0n,1n,32767n])for(const d of [-1n,0n,1n]){
  const sum=q*c+d;if(sum<c*(-32768n)||sum>c*32767n)continue;
  assert.equal(m.vrtl_dsp_average(sum,c),sum/c);cases++;
 }console.log('VRTL_JS dsp cases='+cases);
});
