// Closed checked-i32 source-to-ESM profile; not general program-v2.
// BigInt intermediates preserve exact signed 32-bit multiplication.
const LO=-2147483648n, HI=2147483647n;
const full=()=>[LO,HI];
const bad=s=>{throw new SyntaxError('E_CHECKED_I32_SOURCE: '+s);};
const deny=()=>{throw new SyntaxError('E_CHECKED_I32_UNPROVEN');};
const min=(a,b)=>a<b?a:b, max=(a,b)=>a>b?a:b;
const cmpOps=['<','<=','>','>=','eq','neq'];
const opposite={'<':'>=','<=':'>','>':'<=','>=':'<',eq:'neq',neq:'eq'};
const reverse={'<':'>','<=':'>=','>':'<','>=':'<=',eq:'eq',neq:'neq'};
const reserved=new Set(['pub','fnc','main','i32','int','const','return','do','if','then','else','fi','eq','neq']);
function parse(source){
  if(typeof source!=='string'||source.length>65536)bad('source budget');
  const re=/[ \t\r\n]+|[A-Za-z_][A-Za-z0-9_]*|[0-9]+|<=|>=|&&|\|\||[(){};:=+*<>-]/y;
  const ts=[];
  for(let i=0;i<source.length;){
    re.lastIndex=i;const m=re.exec(source);if(!m)bad('unsupported token');
    i=re.lastIndex;if(!/^[ \t\r\n]/.test(m[0]))ts.push(m[0]);
    if(ts.length>512)bad('token budget');
  }
  let at=0;const bindings=new Map();
  const peek=()=>ts[at], take=t=>peek()===t?(++at,true):false;
  const need=t=>{if(!take(t))bad('expected '+t);};
  function name(){const n=ts[at++];if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(n??'')||reserved.has(n)||n.length>64)bad('identifier');return n;}
  function bind(n){if(bindings.has(n))bad('duplicate binding');const i=bindings.size;bindings.set(n,i);return i;}
  function literal(negative){const t=ts[at++];if(!/^[0-9]+$/.test(t??'')||t.length>10)bad('literal');const n=BigInt(t)*(negative?-1n:1n);if(n<LO||n>HI)bad('literal range');return {k:'lit',n};}
  function atom(d){
    if(d>32)bad('expression depth');
    if(take('-'))return /^[0-9]+$/.test(peek()??'')?literal(true):{k:'sub',a:{k:'lit',n:0n},b:atom(d+1)};
    if(take('(')){const a=expr(d+1);need(')');return a;}
    if(/^[0-9]+$/.test(peek()??''))return literal(false);
    const n=name();if(!bindings.has(n))bad('unbound name');return {k:'var',i:bindings.get(n)};
  }
  function product(d){let a=atom(d);while(take('*'))a={k:'mul',a,b:atom(d)};return a;}
  function expr(d=0){let a=product(d);while(peek()==='+'||peek()==='-'){const k=take('+')?'add':(need('-'),'sub');a={k,a,b:product(d)};}return a;}
  function compare(){const a=expr(),op=ts[at++];if(!cmpOps.includes(op))bad('comparison');return {k:'cmp',op,a,b:expr()};}
  function and(){let a=compare();while(take('&&'))a={k:'and',a,b:compare()};return a;}
  function cond(){let a=and();while(take('||'))a={k:'or',a,b:and()};return a;}
  function ret(){need('return');const r=expr();need(';');return r;}
  need('pub');need('fnc');need('main');need('(');need('i32');bind(name());need(')');need(':');need('i32');need('{');
  const locals=[];
  while(take('const')){need('i32');const n=name();need('=');const a=expr();need(';');locals.push({i:bind(n),a});}
  let guard=null,yes,no;
  if(take('do')){need('if');guard=cond();need('then');yes=ret();if(take('else')){no=ret();need('fi');}else{need('fi');no=ret();}}else yes=ret();
  need('}');if(at!==ts.length)bad('trailing source');
  return {locals,guard,yes,no};
}
function strengthCandidate(n){
  if(n.k!=='mul')return null;
  const leaf=n.a.k==='var'&&n.b.k==='lit'?n.a:n.b.k==='var'&&n.a.k==='lit'?n.b:null;
  if(!leaf)return null;
  const factor=leaf===n.a?n.b.n:n.a.n;
  const negative=factor<0n,magnitude=negative?-factor:factor;
  if(factor<LO||factor>HI||magnitude===0n||(!negative&&magnitude===1n)||(magnitude&(magnitude-1n))!==0n)return null;
  let k=0n;for(let f=magnitude;f>1n;f>>=1n)k++;
  return {leaf,k,negative};
}
function range(n,e,shifts){
  if(!e)return full();
  if(n.k==='lit')return [n.n,n.n];
  if(n.k==='var')return e[n.i];
  const [a,b]=range(n.a,e,shifts),[c,d]=range(n.b,e,shifts);
  let r;
  if(n.k==='add')r=[a+c,b+d];
  else if(n.k==='sub')r=[a-d,b-c];
  else {const p=[a*c,a*d,b*c,b*d];r=[p.reduce(min),p.reduce(max)];}
  if(r[0]<LO||r[1]>HI)deny();
  // Record only reached and already admitted nodes. A literal and local read
  // are total; retaining check() also preserves the runtime overflow boundary.
  if(shifts){const candidate=strengthCandidate(n);if(candidate)shifts.set(n,candidate);}
  return r;
}
function possible(op,[a,b],[c,d]){
  switch(op){
    case '<':return a<d;case '<=':return a<=d;case '>':return b>c;case '>=':return b>=c;
    case 'eq':return a<=d&&c<=b;case 'neq':return !(a===b&&c===d&&a===c);
  }
}
function narrow(e,i,op,k){
  let [a,b]=e[i];
  switch(op){
    case '<':b=min(b,k-1n);break;case '<=':b=min(b,k);break;
    case '>':a=max(a,k+1n);break;case '>=':a=max(a,k);break;
    case 'eq':a=max(a,k);b=min(b,k);break;
    case 'neq':if(a===k)++a;else if(b===k)--b;break;
  }
  if(a>b)return null;const out=e.slice();out[i]=[a,b];return out;
}
function refine(e,n,op,a,b){
  if(!possible(op,a,b))return null;
  if(n.a.k==='var'&&b[0]===b[1])return narrow(e,n.a.i,op,b[0]);
  if(n.b.k==='var'&&a[0]===a[1])return narrow(e,n.b.i,reverse[op],a[0]);
  return e;
}
function join(a,b){if(!a)return b;if(!b)return a;return a.map(([l,h],i)=>[min(l,b[i][0]),max(h,b[i][1])]);}
function paths(n,e,shifts){
  if(!e)return [null,null];
  if(n.k==='cmp'){const a=range(n.a,e,shifts),b=range(n.b,e,shifts);return [refine(e,n,n.op,a,b),refine(e,n,opposite[n.op],a,b)];}
  const [y,no]=paths(n.a,e,shifts);
  if(n.k==='and'){const [ry,rn]=paths(n.b,y,shifts);return [ry,join(no,rn)];}
  const [ry,rn]=paths(n.b,no,shifts);return [join(y,ry),rn];
}
function admit(p,shifts){const e=[full()];for(const l of p.locals)e.push(range(l.a,e,shifts));if(p.guard){const [y,n]=paths(p.guard,e,shifts);range(p.yes,y,shifts);range(p.no,n,shifts);}else range(p.yes,e,shifts);}
function emit(n,shifts){
  const candidate=shifts?.get(n);
  if(candidate){
    const shifted=emit(candidate.leaf,shifts)+'<<'+candidate.k+'n';
    // BigInt intermediates are unbounded; check only the final signed result.
    return candidate.negative?'check(-('+shifted+'))':'check('+shifted+')';
  }
  if(n.k==='lit')return '('+n.n+'n)';
  if(n.k==='var')return 'v'+n.i;
  if(n.k==='cmp')return '('+emit(n.a,shifts)+({eq:'===',neq:'!=='}[n.op]??n.op)+emit(n.b,shifts)+')';
  if(n.k==='and'||n.k==='or')return '('+emit(n.a,shifts)+(n.k==='and'?'&&':'||')+emit(n.b,shifts)+')';
  return 'check('+emit(n.a,shifts)+({add:'+',sub:'-',mul:'*'}[n.k])+emit(n.b,shifts)+')';
}
export function compileCheckedI32GuardedV1(source,{staticAdmission=false,optimizeStrengthReduction=false}={}){
  if(typeof staticAdmission!=='boolean'||typeof optimizeStrengthReduction!=='boolean')bad('profile selector');
  if(optimizeStrengthReduction&&!staticAdmission)bad('strength reduction requires static admission');
  const p=parse(source),shifts=optimizeStrengthReduction?new WeakMap():null;
  if(staticAdmission)admit(p,shifts);
  // Only generated numeric slot names and validated decimal BigInt constants
  // enter output; no original source snippets are interpolated.
  return 'function check(v){if(typeof v!=="bigint")throw new TypeError("E_I32_TYPE");if(v< -2147483648n||v>2147483647n)throw new RangeError("E_I32_OVERFLOW");return v;}\n'+
    'export function main(v0){check(v0);'+p.locals.map(l=>'const v'+l.i+'='+emit(l.a,shifts)+';').join('')+
    (p.guard?'if('+emit(p.guard,shifts)+'){return '+emit(p.yes,shifts)+';}return '+emit(p.no,shifts)+';':'return '+emit(p.yes,shifts)+';')+'}\n';
}
