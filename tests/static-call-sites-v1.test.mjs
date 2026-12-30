import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {staticCallSitesV1,staticFactsV0} from '../src/static-facts-v0.node.mjs';
import {compileToIR,compileIR} from '../src/compiler.mjs';

const source='pub fnc main():int{return add(id(20),id(22));} fnc id(int x):int{return x;} fnc add(int a,int b):int{return a+b;}';
const unit='sha256:'+createHash('sha256').update(source,'utf8').digest('hex');
test('checked compiler IR distinguishes repeated occurrences from distinct direct edges',async()=>{
  const d=staticCallSitesV1(source);
  assert.equal(d.unit,unit);
  assert.equal(d.scope,'checked-scalar-ir');
  assert.equal(d.call_sites_complete,true);
  assert.equal(d.communication_complete,false);
  assert.deepEqual(d.procedures,['__root__.add/2','__root__.id/1','__root__.main/0']);
  assert.deepEqual(d.sites.map(s=>[s.caller,s.ordinal,s.callee,s.relation,s.guard]),[
    ['__root__.main/0',0,'__root__.add/2','call','unproved'],
    ['__root__.main/0',1,'__root__.id/1','call','unproved'],
    ['__root__.main/0',2,'__root__.id/1','call','unproved']]);
  assert.equal(d.site_count,3);assert.equal(d.distinct_edge_count,2);
  assert.deepEqual(d.distinct_call_edges,[
    {caller:'__root__.main/0',callee:'__root__.add/2'},
    {caller:'__root__.main/0',callee:'__root__.id/1'}]);
  assert.deepEqual(staticCallSitesV1(source),d);
  assert.notEqual(staticCallSitesV1(source+' ').unit,unit);
  assert.throws(()=>staticFactsV0(source),/multiple callsites/);
  const emitted=compileIR(compileToIR(source));
  const guest=await import('data:text/javascript;base64,'+Buffer.from(emitted).toString('base64'));
  assert.equal(guest.main(),42n);
  console.log('JS_CHECKED_CALL_SITE_PASS sites=3 edges=2 emitted_result=42');
});
test('owner-scoped ordinals, fail-closed unsupported source, and exact source identity',()=>{
  const d=staticCallSitesV1('pub fnc main():int{return x()+y();} fnc x():int{return z();} fnc y():int{return z();} fnc z():int{return 21;}');
  assert.deepEqual(d.sites.map(s=>[s.caller,s.ordinal,s.callee]),[
    ['__root__.main/0',0,'__root__.x/0'],['__root__.main/0',1,'__root__.y/0'],
    ['__root__.x/0',0,'__root__.z/0'],['__root__.y/0',0,'__root__.z/0']]);
  const zero=staticCallSitesV1('pub fnc main():int{return 42;}');
  assert.equal(zero.site_count,0);assert.equal(zero.communication_complete,false);
  for(const bad of ['fnc main():int{return missing();}','define actor A as end','define module X as pub fnc main():int{return 42;} end','\uFEFF'+source,source+'\uD800',source+'\0'])
    assert.throws(()=>staticCallSitesV1(bad));
});
