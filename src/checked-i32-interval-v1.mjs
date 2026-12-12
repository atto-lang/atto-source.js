// Exact BigInt interval operations for the closed checked-i32 profile.
const min=(a,b)=>a<b?a:b, max=(a,b)=>a>b?a:b;
export function possible(op,[a,b],[c,d]){
  switch(op){
    case '<':return a<d;case '<=':return a<=d;case '>':return b>c;case '>=':return b>=c;
    case 'eq':return a<=d&&c<=b;case 'neq':return !(a===b&&c===d&&a===c);
    default:throw new TypeError('invalid i32 predicate');
  }
}
export function restrict([a,b],op,k){
  switch(op){
    case '<':b=min(b,k-1n);break;case '<=':b=min(b,k);break;
    case '>':a=max(a,k+1n);break;case '>=':a=max(a,k);break;
    case 'eq':a=max(a,k);b=min(b,k);break;
    case 'neq':if(a===k)++a;else if(b===k)--b;break;
    default:throw new TypeError('invalid i32 predicate');
  }
  return a>b?null:[a,b];
}
