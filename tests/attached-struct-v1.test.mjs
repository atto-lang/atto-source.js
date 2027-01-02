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
  assert.equal(await run(build('Point::make(0,0); set p <- Point::make()')),42n);
  assert.throws(()=>build('Point::new()'),/identity class/);
  assert.throws(()=>build('make Point::make()'),/cannot combine/);
  assert.equal(await run(build('Point :: make (40,2)')),42n);
  for(const expr of ['Point::new()','Missing::make()','Point::make(1)','Point::make(true,2)','Point::make','Point: :make()','make Point::make()'])
    assert.throws(()=>build(expr),expr);
  assert.throws(()=>compileAttachedStruct(source.replace('self.y=2;','').replace('Point(40,2)','Point::make()')),/missing initialization/);
});

const abcd=`define struct Abcd {
  int foo
  bool bar
} with {
  constructor(int foo) {
    self.foo = 5;
    self.bar = true
  }
  constructor(int foo, bool bar) { self.foo = foo + 1; self.bar = true; }
}`;
const program=(bindings,result='x.foo')=>abcd+' pub fnc main():int { '+bindings+' return '+result+'; }';
test('qualified shape skips even an exact constructor and preserves field order',async()=>{
  for(const [expr,want] of [['(5)',5n],['{5,true}',5n],['(41)',5n],['(41,false)',42n],['{41,false}',41n]]){
    const code=compileAttachedStruct(program('const Abcd x = Abcd::make'+expr+';'));
    assert.equal(await run(code),want);
  }
  assert.equal(await run(compileAttachedStruct(program('let x = Abcd::make(0); set x <- Abcd::make{40+2,false};'))),42n);
  for(const expr of ['{}','{5}','{5,1}','{true,5}','{5,true,1}','{5,true)','(5,true}','{foo:5,bar:true}'])
    assert.throws(()=>compileAttachedStruct(program('const Abcd x = Abcd::make'+expr+';')),/E_ATTACHED_STRUCT/);
  assert.throws(()=>compileAttachedStruct(program('const Abcd x = Abcd::make{1,true}; set x <- Abcd::make(2);')),/immutable/);
});
test('nested qualified shape copies nominal values and checks nested types',async()=>{
  const src=abcd+` define struct Pair { Abcd a; Abcd b; } with {
    constructor(Abcd a, Abcd b){self.a=a;self.b=b;}
  } fnc main():int {
    let a = Abcd::make{40,false};
    const Pair p = Pair::make{a,Abcd::make{2,true}};
    set a <- Abcd::make(9);
    return p.a.foo+p.b.foo;
  }`;
  assert.equal(await run(compileAttachedStruct(src)),42n);
  assert.throws(()=>compileAttachedStruct(src.replace('{a,Abcd','{1,Abcd')),/shape field type/);
});

test('direct shape preserves boolean fields and skips trapping constructor arithmetic',async()=>{
  const source=program('const Abcd x = Abcd::make{9223372036854775807,false}; const Abcd y = Abcd::make(x.bar);','y.foo')
    .replace('} with {','} with { constructor(bool b){ if(b){self.foo=0;}else{self.foo=42;} self.bar=b; }');
  assert.equal(await run(compileAttachedStruct(source)),42n);
  await assert.rejects(run(compileAttachedStruct(source.replace('{9223372036854775807,false}','(9223372036854775807,false)'))),/E_OVERFLOW/);
});

test('optional on headers share attached lowering across declaration orders',async()=>{
  const body='{ self.foo = x + 1; self.bar = true; }';
  const fields='int foo; bool bar;';
  const main='pub fnc main():int { const Abcd a = Abcd::make(40); const Abcd b = Abcd::make{1,false}; return a.read()+b.foo; }';
  const baseline=compileAttachedStruct('define struct Abcd { '+fields+' } with { constructor(int x) '+body+' mtd read():int {return self.foo;} } '+main);
  for(const shape of ['as '+fields+' end','{ '+fields+' }'])
    for(const visibility of ['','pub '])
      for(const withToken of ['','with '])
        for(const forward of [true,false]){
          const owner='define struct Abcd '+shape;
          const ctor='define '+visibility+'constructor on Abcd '+withToken+'(int x) '+body;
          const src=(forward?ctor+' '+owner:owner+' '+ctor)+' define mtd on Abcd read():int {return self.foo;} '+main;
          const code=compileAttachedStruct(src);
          assert.equal(code,baseline);
          assert.equal(await run(code),42n);
        }
});
test('on is contextual, signatures are shared and invalid attachments fail',async()=>{
  const shape='define struct Box as int on; end ';
  const ctor='define constructor on Box with () { self.on=42; } ';
  const main='fnc main():int { const Box x=Box::make(); return x.on; }';
  assert.equal(await run(compileAttachedStruct(shape+ctor+main)),42n);
  for(const bad of [ctor.replace('Box','Missing'),ctor.replace('on Box','Box'),ctor.replace('with','with with'),ctor.replace('self.on=42;',''),ctor+ctor.replace('with',''), 'with {constructor(){self.on=1;}} '+ctor])
    assert.throws(()=>compileAttachedStruct(shape+bad+main),/E_ATTACHED_STRUCT/);
});
test('owner header and on header use the same overload set',async()=>{
  const prefix='define struct A as int x; end ';
  const main='fnc main():int { let a=A::make(42); return a.x; }';
  for(const header of ['constructor (A)(int x)','pub constructor (A) (int x): self']){
    const src=prefix+header+' { self.x=x; } ';
    assert.equal(await run(compileAttachedStruct(src+main)),42n);
    assert.throws(()=>compileAttachedStruct(src+'define constructor on A(int y){self.x=y;} '+main),/duplicate constructor/);
  }
});

const overloadSource=(members,call='A::make(40)',result='a.x')=>
  'define struct A { int x; } with {'+members+'} fnc main():int { let mut a='+call+'; return '+result+'; }';
const compileOverloads=src=>compileAttachedStruct(src,{omissionDefaults:true});
test('exact types and complete calls win independently of overload order',async()=>{
  const members=[
    'constructor(int x){self.x=x;}',
    'constructor(bool b){self.x=1;}',
    'constructor(int x,int y? ??= 9){self.x=x+y;}',
    'mtd read(int n):int {return self.x+n;}',
    'mtd read(bool b):int {return 7;}',
    'mtd read(int n,bool b? ??= false):int {return 99;}',
  ];
  for(const order of [members,[...members].reverse()]){
    const emit=(call,result)=>compileOverloads(overloadSource(order.join(' '),call,result));
    assert.equal(await run(emit('A::make(40)','a.read(2)')),42n);
    assert.equal(await run(emit('A::make(true)','a.read(false)+a.x')),8n);
    assert.equal(await run(emit('A::make(40,2)')),42n);
    assert.equal(await run(emit('A::make(40)','a.read(2,false)')),99n);
  }
});
test('trailing literal defaults are opt-in and shared by constructors and methods',async()=>{
  const members='constructor(int x? ??= 41){self.x=x;} mtd add(int n? ??= 1):int{return self.x+n;}';
  const src=overloadSource(members,'A::make()','a.add()');
  assert.throws(()=>compileAttachedStruct(src),/omission profile/);
  assert.equal(await run(compileOverloads(src)),42n);
  assert.equal(await run(compileOverloads(src.replace('a.add()','a.add(0)'))),41n);
  assert.equal(await run(compileOverloads(src.replace('??= 1','??= -1'))),40n);
  assert.throws(()=>compileOverloads(src.replace('??= 1','??= true')),/default type/);
  assert.throws(()=>compileOverloads(src.replace('??= 1','??= 1,int y')),/required parameter/);
});
test('omission ties, duplicate signatures and implicit conversions fail statically',()=>{
  const ctor='constructor(int x){self.x=x;}';
  const a='constructor(int x,int y? ??= 2){self.x=x+y;}';
  const b='constructor(int x,bool b? ??= false,int z? ??= 3){self.x=x+z;}';
  for(const pair of [a+b,b+a])assert.throws(()=>compileOverloads(overloadSource(pair)),/ambiguous overload/);
  const methods='mtd f(int x? ??= 2):int{return x;} mtd f(bool b? ??= true):int{return 3;}';
  assert.throws(()=>compileOverloads(overloadSource(ctor+methods,undefined,'a.f()')),/ambiguous overload/);
  assert.throws(()=>compileOverloads(overloadSource(ctor+methods+'mtd f(int y):bool{return true;}')),/method profile|duplicate/);
  assert.throws(()=>compileOverloads(overloadSource(ctor,'A::make(false)')),/constructor identity/);
});
test('mutable overloads resolve using supplied types before receiver checks',async()=>{
  const members='constructor(int x){self.x=x;} mut mtd add(int n):void{self.x=self.x+n;} mut mtd add(bool b):void{self.x=0;}';
  const src=overloadSource(members,'A::make(40); a.add(2)');
  assert.equal(await run(compileOverloads(src)),42n);
  assert.equal(await run(compileOverloads(src.replace('add(2)','add(false)'))),0n);
});
test('indexed selection agrees with exhaustive two-overload filtering',async()=>{
  const vectors=['','i','b','ii','ib','bi','bb'];
  const signatures=vectors.flatMap(types=>Array.from({length:types.length+1},(_,required)=>({types,required})));
  const params=({types,required})=>[...types].map((t,i)=>(t==='i'?'int':'bool')+' p'+i+(i<required?'':'? ??= '+(t==='i'?'0':'false'))).join(',');
  for(const left of signatures)for(const right of signatures){
    if(left.types===right.types)continue;
    const pair=[left,right];
    const defs=pair.map((s,i)=>'constructor('+params(s)+'){self.x='+i+';}').join(' ');
    for(const supplied of vectors){
      const args=[...supplied].map(t=>t==='i'?'1':'true').join(',');
      const src=overloadSource(defs,'A::make('+args+')');
      const viable=pair.filter(s=>s.required<=supplied.length&&s.types.startsWith(supplied));
      const full=viable.find(s=>s.types===supplied);
      if(full||viable.length===1)assert.equal(await run(compileOverloads(src)),BigInt(pair.indexOf(full??viable[0])));
      else assert.throws(()=>compileOverloads(src),viable.length?/ambiguous overload/:/constructor identity/);
    }
  }
});

test('delegation uses the same exact and omission tiers before cycle checks',async()=>{
  const build=members=>compileAttachedStruct(overloadSource(members,'A::make()'),{
    omissionDefaults:true,constructorDelegation:true
  });
  const start='constructor(){constructor(40);}';
  const fallback='constructor(int x,int y? ??= 2){self.x=x+y;}';
  const full='constructor(int x){self.x=x;}';
  const other='constructor(int x,bool b? ??= true){self.x=1;}';
  for(const members of [start+fallback,fallback+start])
    assert.equal(await run(build(members)),42n);
  assert.equal(await run(build(start+fallback+other+full)),40n);
  assert.throws(()=>build(start+fallback+other),/ambiguous overload/);
  assert.throws(()=>build(start+'constructor(int x,int y? ??= 2){constructor();}'),/delegation cycle/);
  assert.throws(()=>build('constructor(){self.x=1;} constructor(bool b? ??= true){constructor(1);}'),/unresolved constructor delegation/);
  assert.throws(()=>build(start+'constructor(int x,int y? ??= 1){constructor(x);}'),/delegation cycle/);
});

test('nominal shape arguments resolve by owner even for identical layouts',async()=>{
  const src=`define struct L { int x; } with { constructor(int x){self.x=x+1;} }
    define struct R { int x; } with { constructor(int x){self.x=x;} }
    define struct B { L left; R right; } with {
      constructor(L a,R b){self.left=a;self.right=b;}
      constructor(R b,L a){self.left=a;self.right=b;}
    }
    fnc main():int { const B b=B::make(R::make{2},L::make{40});return b.left.x+b.right.x; }`;
  assert.equal(await run(compileAttachedStruct(src)),42n);
  assert.throws(()=>compileAttachedStruct(src.replace('R::make','L::make')),/constructor identity/);
});

test('named arguments stage source order before formal permutation and default binding',async()=>{
  const source=`define struct A { int x; } with {
    constructor(int a, int b? ??= 2, int c? ??= 3){self.x=a+b+c;}
    mut mtd set(int a,int b):void{self.x=a-b;}
    mtd read(int a,int b):int{return self.x+a-b;}
  } fnc main():int {
    let mut a=A::make(c:10+1,a:20+2);
    a.set(b:30+3,a:40+4);
    return a.read(b:50+5,a:60+6);
  }`;
  const esm=compileOverloads(source);
  const traced=esm.replace('function _checked(v){','export const trace=[]; function _checked(v){trace.push(v);');
  const guest=await import('data:text/javascript,'+encodeURIComponent(traced));
  assert.equal(guest.main(),22n);
  assert.deepEqual(guest.trace,[11n,22n,24n,35n,33n,44n,11n,55n,66n,77n,22n]);
  assert.throws(()=>compileOverloads(source.replace('a:20+2','c:20+2')),/duplicate argument/);
  assert.throws(()=>compileOverloads(source.replace('a:20+2','20+2')),/positional after named/);
  assert.throws(()=>compileAttachedStruct(source),/omission profile/);
});
test('named delegation preserves explicit arguments and fills only missing slots',async()=>{
  const src=overloadSource('constructor(){constructor(z:1,x:39);} constructor(int x,int y? ??= 2,int z? ??= 0){self.x=x+y+z;}','A::make()');
  const compile=s=>compileAttachedStruct(s,{constructorDelegation:true,omissionDefaults:true});
  assert.equal(await run(compile(src)),42n);
  assert.throws(()=>compile(src.replace('z:1','x:1')),/duplicate argument/);
});
test('contextual named inference uses only previously supplied types',async()=>{
  const source=`define struct L {int n;} with {constructor(int n){self.n=n;}}
    define struct R {int n;} with {constructor(int n){self.n=n;}}
    define struct P {L l;R r;} with {
      constructor(int tag,L item,R extra){self.l=item;self.r=extra;}
      constructor(bool tag,R item,L extra){self.r=item;self.l=extra;}
    } fnc main():int{
      let p=P::make(tag:1,item:make {n:2},extra:R::make{40});
      return p.l.n+p.r.n;
    }`;
  assert.equal(await run(compileOverloads(source)),42n);
  assert.equal(await run(compileOverloads(source.replace('tag:1,item:make {n:2},extra:R::make{40}','extra:R::make{40},item:make {n:2},tag:1'))),42n);
  assert.throws(()=>compileOverloads(source.replace('tag:1,item:make {n:2},','item:make {n:2},tag:1,')),/ambiguous/);
});
test('nontrailing omission cannot consume a required positional slot',async()=>{
  const s=`define struct A { int x; } with {
    constructor(int first? ??= 40,int last){self.x=first+last;}
    mtd add(int n? ??= 0,int tail):int{return self.x+n+tail;}
  } fnc main():int {const A a=A::make(last:1);return a.add(tail:1);}`;
  assert.equal(await run(compileOverloads(s)),42n);
  assert.equal(await run(compileOverloads(s.replace('last:1','2,3').replace('tail:1','5,6'))),16n);
  for(const bad of [s.replace('last:1','1'),s.replace('last:1',''),s.replace('tail:1','1'),s.replace('last:1','first:1')])
    assert.throws(()=>compileOverloads(bad),/identity|missing argument/);
});

test('lexical parameters win over contextual option and omission tokens',async()=>{
  for(const name of ['omit','_','None']){
    const src=overloadSource('constructor(int '+name+',bool flag){constructor('+name+');} constructor(int x? ??= 42){self.x=x;} constructor(int? x){self.x=99;}','A::make(7,true)');
    const code=compileAttachedStruct(src,{constructorDelegation:true,omissionDefaults:true});
    assert.equal(await run(code),7n);
  }
});

test('a later label may skip a default following a contextual positional operand',async()=>{
  const src=`define struct L {int n;} with {constructor(int n){self.n=n;}}
    define struct P {L l;int y;} with {constructor(L l,int x? ??= 1,int y){self.l=l;self.y=y;}}
    fnc main():int {let p=P::make(make {n:2},y:40);return p.l.n+p.y;}`;
  assert.equal(await run(compileOverloads(src)),42n);
});

test('option fallback and omission provenance survive forwarding as a supplied value',async()=>{
  const compile=arg=>compileAttachedStruct(overloadSource(
    'constructor(bool flag,int? x? ??= None){constructor(x);} constructor(int? x? ?= 7 ??= 8){if(x is omitted){self.x=0;}else{if(x == Some(7)){self.x=42;}else{self.x=1;}}}',
    'A::make('+arg+')'),{constructorDelegation:true,omissionDefaults:true});
  assert.equal(await run(compile('true')),42n);
  assert.equal(await run(compile('true,Some(0)')),1n);
  assert.equal(await run(compile('')),0n);
});

test('Option aliases share identity and scalar payloads never lift at call boundaries',async()=>{
  const defs='constructor(x?: Option<int> ?= 7 ??= None){if(x == None){self.x=1;}else{self.x=42;}}';
  for(const [args,value] of [['',1n],['None',42n],['x:Some(0)',42n],['_',1n],['omit',1n]])
    assert.equal(await run(compileOverloads(overloadSource(defs,'A::make('+args+')'))),value);
  for(const args of ['0','Some(false)','None()','x:omit','Some(None)'])
    assert.throws(()=>compileOverloads(overloadSource(defs,'A::make('+args+')')),/E_ATTACHED_STRUCT/);
  for(const bad of ['int x ?= 7','int? x ??= 7','int? x? ??= 1 ?= 7','int? x? ?= 3 ?? 7','int? x? ?= false','int? x? ? = 1'])
    assert.throws(()=>compileOverloads(overloadSource('constructor('+bad+'){self.x=0;}','A::make()')),/E_ATTACHED_STRUCT/);
});

test('omission masks are emitted only when observed and use formal slot indices',async()=>{
  const src=overloadSource('constructor(int x? ??= 5){self.x=x;} mtd probe(int x? ??= 0,bool? y?):bool{return y is omitted;}','A::make()','a.x');
  assert.doesNotMatch(compileOverloads(src.replace('y is omitted','y == None')),/_omitted/);
  const witness='constructor(int x? ??= 0,bool? y?){if(y is omitted){self.x=42;}else{self.x=1;}}';
  for(const [args,n] of [['x:1',42n],['y:None',1n],['_,Some(false)',1n],['1,omit',42n]])
    assert.equal(await run(compileOverloads(overloadSource(witness,'A::make('+args+')'))),n);
});

test('empty shapes retain nominal identity before and after out-of-line declarations',async()=>{
  const source=`define constructor on A with (int x) {}
    define struct A as end
    define mtd on A answer():int{return 42;}
    fnc main():int{const A a=A::make{};return a.answer();}`;
  assert.equal(await run(compileAttachedStruct(source)),42n);
  assert.throws(()=>compileAttachedStruct(source.replace('make{}','make()')),/constructor identity/);
  assert.throws(()=>compileAttachedStruct(source.replace('make{}','make{1}')),/field count/);
});

test('zero-width values cannot bypass field or parameter budgets',()=>{
  const names=Array.from({length:9},(_,i)=>'A x'+i);
  const guest=body=>'define struct A {} '+body+' fnc main():int{const A a=A::make{};return 42;}';
  assert.throws(()=>compileAttachedStruct(guest('define struct B {'+names.join(';')+';}')),/leaf limit/);
  assert.throws(()=>compileAttachedStruct(guest('define struct B {} with {constructor('+names.join(',')+'){}}')),/formal budget|formal limit/);
});

test('checked omission expressions see only earlier bound slots',async()=>{
  const program=(expr,args)=>'define struct A {int n;} with {constructor(x: int, y?: int ??='+expr+
    ', z?: int ??= y*2){self.n=z;}} fnc main():int{const A a=A::make('+args+');return a.n;}';
  const compile=(expr,args)=>compileAttachedStruct(program(expr,args),{omissionDefaults:true});
  assert.equal(await run(compile('x+1','20')),42n);
  assert.equal(await run(compile('x+1','x:20,z:11')),11n);
  assert.equal(await run(compile('x+1','y:21,x:9223372036854775807')),42n);
  await assert.rejects(run(compile('x+1','9223372036854775807')),/E_OVERFLOW/);
  assert.throws(()=>compile('z+1','1,2,3'),/unknown parameter/);
  assert.throws(()=>compile('self.n','1,2,3'),/self unavailable/);
  assert.throws(()=>compile('true','1,2,3'),/default type mismatch/);
});
