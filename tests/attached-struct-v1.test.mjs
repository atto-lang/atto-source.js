import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {join,isAbsolute} from 'node:path';
import {compileAttachedStruct} from '../src/attached-struct-v1.mjs';
const fixtureHead='c60198196873889fdb4f64e37f65e882e49d97ea';
const fixtureTree='02408897b5eb20da6d592206afb828da7c1a2b7e';
const required=process.env.ATTO_ATTACHED_STRUCT_REQUIRED==='1';
const run=async code=>(await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))).main();
const example='define struct Point { int x; int y; } with { constructor(int x, int y) { self.x = x; self.y = y; } mtd int • sum(){return self.x+self.y;} } pub fnc main():int { let p = Point(40,2); return p.sum(); }';
test('independent checked ESM emitter executes and rejects source',async()=>{
  const code=compileAttachedStruct(example);assert.equal(code,compileAttachedStruct(example));assert.equal(await run(code),42n);
  for(const s of [example+' fnc extra():int{return 1;}',example.replace('40,2','9223372036854775808,2'),example.replace('self.y = y;','self.x = y;'),example.replace('p.sum()','p.constructor()'),example.replace('Point(40,2)','Point(true,2)'),'\u202e'+example,example.replace('40,2','40,2,3')])assert.throws(()=>compileAttachedStruct(s),/E_ATTACHED_STRUCT/);
});
test('exact common attached struct corpus through independent JS source emitter',{skip:!required},async()=>{
  const root=process.env.ATTO_STRUCT_FIXTURE_ROOT;assert.ok(root&&isAbsolute(root));
  const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',timeout:10000}).trim();
  assert.equal(git('rev-parse','HEAD'),fixtureHead);assert.equal(git('rev-parse','HEAD^{tree}'),fixtureTree);assert.equal(git('status','--porcelain','--untracked-files=all'),'');
  const dir=join(root,'fixtures/attached-struct-seven-target-v1');
  const rows=(await readFile(join(dir,'manifest.tsv'),'utf8')).trim().split('\n').map(l=>l.split('\t'));
  assert.equal(rows.length,15);assert.equal(new Set(rows.map(r=>r[0])).size,15);
  assert.deepEqual(rows.map(r=>r[0]).sort(),(await readdir(dir)).filter(n=>n.endsWith('.atto')).sort());
  const receipt={positive:0,reject:0,overflow:0};
  for(const [name,expected,...rest] of rows){assert.equal(rest.length,0);assert.match(name,/^[a-z-]+\.atto$/);assert.match(expected,/^(reject|overflow|-?(0|[1-9][0-9]*))$/);const source=await readFile(join(dir,name),'utf8');
    if(expected==='reject'){assert.throws(()=>compileAttachedStruct(source),/E_ATTACHED_STRUCT/,name);receipt.reject++;continue}
    const code=compileAttachedStruct(source);assert.equal(code,compileAttachedStruct(source),name);
    if(expected==='overflow'){await assert.rejects(run(code),/E_OVERFLOW/,name);receipt.overflow++}else{assert.equal(await run(code),BigInt(expected),name);receipt.positive++}
  }assert.deepEqual(receipt,{positive:4,reject:9,overflow:2});console.log('INDEPENDENT_JS_ATTACHED_STRUCT_RECEIPT',JSON.stringify(receipt));
});

test('contextual make invokes the declared constructor and preserves nominal category',async()=>{
  for(const spelling of ['let Point p = make {x:40,y:2};','let Point p = make {y:2,x:40};','let p = make Point {x:40,y:2};']){
    const source=example.replace('let p = Point(40,2);',spelling);
    assert.equal(await run(compileAttachedStruct(source)),42n);
  }
  for(const spelling of ['let p = make {x:40,y:2};','let Point p = new {x:40,y:2};','let Point p = make {x:40};','let Point p = make {x:40,x:2};','let Point p = make {x:true,y:2};','let Point p = make {x:40,z:2};','let Point p = make {x=40,y:2};']){
    assert.throws(()=>compileAttachedStruct(example.replace('let p = Point(40,2);',spelling)),/E_ATTACHED_STRUCT/);
  }
  const reverse=example.replace('constructor(int x, int y)','constructor(int y, int x)').replace('self.x+self.y','self.x-self.y').replace('let p = Point(40,2);','let Point p = make {x:40,y:2};');
  assert.equal(await run(compileAttachedStruct(reverse)),38n);
});

test('nested contextual make preserves the declared field owner and value isolation',async()=>{
  const source='define struct Point { int x; int y; } with { constructor(int x, int y) { self.x=x; self.y=y; } mut mtd change(int n):void {self.x=n;} } define struct Scene { Point origin; int bias; } with { constructor(int bias, Point origin) { self.origin=origin; self.bias=bias; } mtd int • total(){return self.origin.x+self.origin.y+self.bias;} } pub fnc main():int { let Scene s = make {origin:make {y:2,x:39},bias:1}; return s.total(); }';
  assert.equal(await run(compileAttachedStruct(source)),42n);
  assert.equal(await run(compileAttachedStruct(source.replace('make {y:2,x:39}','make Point {y:2,x:39}'))),42n);
  const isolation=source.replace('let Scene s = make {origin:make {y:2,x:39},bias:1};','let mut Point p = make {x:39,y:2}; let Scene s = make {origin:p,bias:1}; p.change(100);');
  assert.equal(await run(compileAttachedStruct(isolation)),42n);
  for(const value of ['new {x:39,y:2}','make Scene {x:39,y:2}','make {x:39}','make {x:39,y:true}','make {x:39,x:2}'])
    assert.throws(()=>compileAttachedStruct(source.replace('make {y:2,x:39}',value)),/E_ATTACHED_STRUCT/);
  assert.throws(()=>compileAttachedStruct(source.replace('bias:1','bias:make {x:1,y:2}')),/E_ATTACHED_STRUCT/);
});

test('colon-annotated contextual make agrees with type-first spelling',async()=>{
  const source=example.replace('let p = Point(40,2);','let p: Point = make {y:2,x:40};');
  const typed=source.replace('p: Point','Point p');
  assert.equal(compileAttachedStruct(source),compileAttachedStruct(typed));
  assert.equal(await run(compileAttachedStruct(source)),42n);
  for(const bad of ['let p: int = make {x:40,y:2};','let p: Unknown = make {x:40,y:2};','let p: Point = new {x:40,y:2};'])
    assert.throws(()=>compileAttachedStruct(example.replace('let p = Point(40,2);',bad)),/E_ATTACHED_STRUCT/);
});

test('contextual make in constructor arguments uses a unique viable nominal formal',async()=>{
  const point='define struct Point { int x; int y; } with { constructor(int x,int y){self.x=x;self.y=y;} } ';
  const scene='define struct Scene { Point origin; int bias; } with { constructor(int bias,Point origin){self.origin=origin;self.bias=bias;} mtd int • total(){return self.origin.x+self.origin.y+self.bias;} } ';
  const body='pub fnc main():int { let s=Scene(1,make {y:2,x:39}); return s.total(); }';
  assert.equal(await run(compileAttachedStruct(point+scene+body)),42n);
  assert.equal(await run(compileAttachedStruct(point+scene+body.replace('make {','make Point {'))),42n);
  const other=point.replaceAll('Point','Other');
  const overloaded=scene.replace(' mtd int',' constructor(int bias,Other other,Point origin){self.origin=origin;self.bias=bias;} mtd int');
  assert.equal(await run(compileAttachedStruct(point+other+overloaded+body)),42n);
  const ambiguous=overloaded.replace(' mtd int',' constructor(int bias,Point origin,Other other){self.origin=origin;self.bias=bias;} mtd int');
  const three=body.replace('Scene(1,make {y:2,x:39})','Scene(1,make {y:2,x:39},make Other {x:0,y:0})');
  assert.throws(()=>compileAttachedStruct(point+other+ambiguous+three),/ambiguous or missing contextual constructor argument owner/);
  assert.equal(await run(compileAttachedStruct(point+other+ambiguous+three.replace('make {','make Point {'))),42n);
  // Nested delimiters and comments must not change the outer arity.
  assert.equal(await run(compileAttachedStruct(point+other+overloaded+body.replace('Scene(1,','Scene((1), /* , ) */ '))),42n);
  for(const bad of ['Scene(1,,make {y:2,x:39})','Scene(1,make {y:2,x:39},)','Scene(1,make {y:2,x:39}) )','Scene(1,make {y:2,x:39)'])
    assert.throws(()=>compileAttachedStruct(point+scene+body.replace('Scene(1,make {y:2,x:39})',bad)),/E_ATTACHED_STRUCT/);
  for(const bad of ['new {y:2,x:39}','make {x:39}','make Other {x:39,y:2}','make {x:39,y:true}'])
    assert.throws(()=>compileAttachedStruct(point+other+scene+body.replace('make {y:2,x:39}',bad)),/E_ATTACHED_STRUCT/);
  assert.throws(()=>compileAttachedStruct(point+scene+body.replace('Scene(1,','Scene(make {x:1,y:2},')),/E_ATTACHED_STRUCT/);
});


test('seeded scalar arrays refine size and execute checked physical column operations',async()=>{
  const source='define struct Particle { int x; int y; int velocity; } with { constructor(int x,int y,int v){self.x=x;self.y=y;self.velocity=v;} } type Base = <T=Particle,size=5,layout=soa>; pub fnc main():int { let particles: Array<infer X from Base> = [make {x:10,y:20,velocity:1},make {velocity:2,x:30,y:40}] with {size=infer}; particles[0].x += 5; return particles.columns.x[0]; }';
  const code=compileAttachedStruct(source);
  assert.equal(await run(code),15n);
  assert.match(code,/new BigInt64Array\(6\)/);
  assert.match(code,/_array\[2\]=_f1/); // SoA y[0]
  assert.match(compileAttachedStruct(source.replace('layout=soa','layout=aos')),/_array\[1\]=_f1/);
  assert.equal(await run(compileAttachedStruct(source.replace('layout=soa','layout=aos'))),15n);
  assert.equal(await run(compileAttachedStruct(source.replace('particles.columns.x[0]','X.size+Base.size'))),7n);
  assert.equal(await run(compileAttachedStruct(source.replace('size=infer','size=2'))),15n);
  assert.equal(await run(compileAttachedStruct(source.replace('size=5','size=2').replace(' with {size=infer}',''))),15n);
  assert.equal(compileAttachedStruct(source.replace('T=Particle,size=5,layout=soa','layout=soa,size=5,T=Particle')),code);
  for(const bad of [source.replace(' with {size=infer}',''),source.replace('size=infer','size=3'),source.replace('size=5','size=1025'),source.replace('size=5','size=5,size=5'),source.replace('T=Particle','T=Unknown'),source.replace('infer X from Base','infer Base from Base'),source.replace('infer X from Base','infer particles from Base'),source.replace('from Base','from Unknown'),source.replace('make {','new {'),source.replace('x:10,y:20,velocity:1','x:10,y:20'),source.replace('particles[0]','particles[2]'),source.replace('columns.x[0]','columns.x[2]'),source.replace('x:10','x:X.size')])
    assert.throws(()=>compileAttachedStruct(bad),/E_ATTACHED_STRUCT|E_PARAMETRIC_BUNDLE/,bad);
});


test('direct destination construction avoids row objects and stages scalar fields before stores',async()=>{
  const source='define struct Particle { int x; int y; int velocity; } with { constructor(int v,int a,int b){self.x=a;self.y=b;self.velocity=v;} } type Base = <T=Particle,size=5,layout=soa>; pub fnc main():int { let particles: Array<infer X from Base> = [make {velocity:1+0,y:20,x:10},make {y:40,x:30,velocity:2}] with {size=infer}; particles[0].x += 5; return particles.columns.x[0]; }';
  for(const layout of ['soa','aos']){
    const input=source.replace('layout=soa','layout='+layout), code=compileAttachedStruct(input), main=code.split('export function main(){')[1];
    assert.equal((main.match(/new BigInt64Array\(/g)||[]).length,1);
    assert.doesNotMatch(main,/_row|_c\d+_\d+\(|=>|\.slice\(/);
    assert.match(main,/\{const _f0=_checked\(\(1n\)\+\(0n\)\);const _f1=20n;const _f2=10n;_array\[/);
    for(const [field,index,expected] of [['x',0,15n],['x',1,30n],['y',0,20n],['y',1,40n],['velocity',0,1n],['velocity',1,2n]]){
      assert.equal(await run(compileAttachedStruct(input.replace('return particles.columns.x[0]','return particles.columns.'+field+'['+index+']'))),expected);
    }
    await assert.rejects(run(compileAttachedStruct(input.replace('velocity:1+0','velocity:9223372036854775807+1'))),/E_OVERFLOW/);
    assert.throws(()=>compileAttachedStruct(input.replace('self.velocity=v;','self.velocity=a;')),/E_ATTACHED_STRUCT/);
  }
});


test('nested direct destination rows flatten leaves in lexical order and snapshot existing values',async()=>{
  const source='define struct Point { int x; int y; } with { constructor(int b,int a){self.x=a;self.y=b;} mut mtd void • change(int value){self.x=value;} } define struct Particle { Point origin; int velocity; } with { constructor(int v,Point p){self.origin=p;self.velocity=v;} } type Base = <T=Particle,size=5,layout=soa>; pub fnc main():int { let mut Point p = make {x:30,y:40}; let particles: Array<infer X from Base> = [make {velocity:1,origin:make {y:20,x:10}},make {origin:p,velocity:2}] with {size=infer}; p.change(999); particles[0].origin.x += 5; return particles.columns.origin.x[0]; }';
  for(const layout of ['soa','aos']){
    const input=source.replace('layout=soa','layout='+layout), code=compileAttachedStruct(input), main=code.split('export function main(){')[1], array=main.slice(main.indexOf('const _array='));
    assert.equal((array.match(/new BigInt64Array\(/g)||[]).length,1);
    assert.doesNotMatch(array,/_row|_c\d+_\d+\(|=>|\.slice\(/);
    assert.match(array,/\{const _f0=1n;const _f1=20n;const _f2=10n;_array\[/);
    for(const [field,index,expected] of [['origin.x',0,15n],['origin.x',1,30n],['origin.y',0,20n],['origin.y',1,40n],['velocity',0,1n],['velocity',1,2n]]){
      assert.equal(await run(compileAttachedStruct(input.replace('return particles.columns.origin.x[0]','return particles.columns.'+field+'['+index+']'))),expected);
    }
    await assert.rejects(run(compileAttachedStruct(input.replace('y:20,x:10','y:9223372036854775807+1,x:10'))),/E_OVERFLOW/);
    for(const bad of [input.replace('origin:make {','origin:new {'),input.replace('origin:make {','origin:make Particle {'),input.replace('y:20,x:10','y:20'),input.replace('y:20,x:10','y:20,y:10'),input.replace('columns.origin.x[0]','columns.origin[0]'),input.replace('columns.origin.x[0]','columns.origin.x[2]'),input.replace('self.y=b;','self.y=a;')]) assert.throws(()=>compileAttachedStruct(bad),/E_ATTACHED_STRUCT/);
  }
});

test('seeded AoSoA uses checked constant lanes and zeroed tail padding',async()=>{
  const source='define struct Particle { int x; int y; } with { constructor(int b,int a){self.x=a;self.y=b;} } type Base = <T=Particle,size=5,layout=aosoa(3)>; pub fnc main():int { let particles: Array<infer X from Base> = [make {y:10,x:1},make {y:20,x:2},make {y:30,x:3},make {y:40,x:4}] with {size=infer}; particles[3].x += 5; return particles.columns.x[3]; }';
  const code=compileAttachedStruct(source),main=code.split('export function main(){')[1];
  assert.match(main,/new BigInt64Array\(12\)/);
  assert.doesNotMatch(main,/_row|_c\d+_\d+\(|=>|\.slice\(/);
  assert.equal(await run(code),9n);
  for(const [field,values] of [['x',[1n,2n,3n,9n]],['y',[10n,20n,30n,40n]]]) for(const [i,expected] of values.entries())
    assert.equal(await run(compileAttachedStruct(source.replace('particles.columns.x[3]','particles.columns.'+field+'['+i+']'))),expected);
  // Test-only instrumentation returns private storage after the emitted body.
  // The guest language cannot expose the buffer or write logical tail cells.
  const exposed=code.replace(/return _array\[6\];\}\s*$/,'return _array;}');
  assert.notEqual(exposed,code);
  const cells=await run(exposed);
  assert.deepEqual([...cells],[1n,2n,3n,10n,20n,30n,9n,0n,0n,40n,0n,0n]);
  assert.equal(await run(compileAttachedStruct(source.replace('particles.columns.x[3]','X.size+Base.size'))),9n);
  for(const lanes of ['1','4','1024']) assert.equal(await run(compileAttachedStruct(source.replace('aosoa(3)','aosoa('+lanes+')'))),9n);
  for(const bad of [source.replace('aosoa(3)','aosoa(0)'),source.replace('aosoa(3)','aosoa(1025)'),source.replace('aosoa(3)','aosoa(n)'),source.replace('aosoa(3)','aosoa(-1)'),source.replace('particles[3]','particles[4]'),source.replace('columns.x[3]','columns.x[4]')]) assert.throws(()=>compileAttachedStruct(bad),/E_ATTACHED_STRUCT|E_PARAMETRIC_BUNDLE/);
});

test('seeded direct storage matches an independent physical oracle over layout and tail boundaries',async()=>{
  const counts=[0,1,2,3,4,5,7,8,16,17,33];
  const layouts=['aos','soa',...[1,2,3,4,7,16,1024].map(n=>'aosoa('+n+')')];
  for(const count of counts) for(const layout of layouts){
    const rows=Array.from({length:count},(_,i)=>[BigInt(i+1),-BigInt(100+i),BigInt(1000+i)]);
    const literal=rows.map(([x,y,v])=>`make {v:${v},y:${y},x:${x}}`).join(',');
    const source=`define struct Particle { int x; int y; int v; } with { constructor(int a,int b,int c){self.x=a;self.y=b;self.v=c;} } type Base = <T=Particle,size=64,layout=${layout}>; pub fnc main():int { let particles: Array<infer X from Base> = [${literal}] with {size=infer}; return X.size; }`;
    const code=compileAttachedStruct(source),label=layout+' count='+count;
    assert.equal(await run(code),BigInt(count),label);
    const exposed=code.replace(/return [0-9]+n;\}\s*$/,'return _array;}');
    assert.notEqual(exposed,code,label);
    const expected=[];
    if(layout==='aos') for(const row of rows) expected.push(...row);
    else if(layout==='soa') for(let field=0;field<3;field++) for(const row of rows) expected.push(row[field]);
    else {
      const lanes=Number(layout.slice(6,-1));
      for(let start=0;start<count;start+=lanes) for(let field=0;field<3;field++) for(let lane=0;lane<lanes;lane++) expected.push(rows[start+lane]?.[field]??0n);
    }
    assert.deepEqual([...(await run(exposed))],expected,label);
    assert.throws(()=>compileAttachedStruct(source.replace('return X.size;',`return particles.columns.x[${count}];`)),/E_ATTACHED_STRUCT/,label);
  }
});

test('virtual struct make shares checked overloads and replacement semantics',async()=>{
  const source=example.replace('constructor(int','constructor(){self.x=40;self.y=2;} constructor(int');
  const build=expr=>compileAttachedStruct(source.replace('Point(40,2)',expr));
  for(const args of ['()','(40,2)']){
    const code=build('Point::make'+args);
    assert.equal(code,build('make Point'+args));
    assert.equal(await run(code),42n);
  }
  assert.equal(await run(build('Point::make(0,0); p = Point::make()')),42n);
  assert.throws(()=>build('Point::new()'),/identity class/);
  assert.throws(()=>build('make Point::make()'),/cannot combine/);
  assert.equal(await run(build('Point :: make (40,2)')),42n);
  for(const expr of ['Point::new()','Missing::make()','Point::make(1)','Point::make(true,2)','Point::make','Point: :make()','make Point::make()'])
    assert.throws(()=>build(expr),expr);
  assert.throws(()=>compileAttachedStruct(source.replace('self.y=2;','').replace('Point(40,2)','Point::make()')),/missing initialization/);
});
