// Independent arithmetic oracle for the checked scalar guest corpus.
export const lo=-(1n<<63n),hi=(1n<<63n)-1n;
export const points=[lo,lo+1n,-2n,-1n,0n,1n,2n,hi-1n,hi];
const fits=x=>BigInt.asIntN(64,x)===x;
export function oracle(a,b,c,right){
  const middle=right?b+c:a+b;
  if(!fits(middle))return ['intermediate',0n];
  const total=a+b+c;
  return fits(total)?['value',total]:['final',0n];
}
export function* cases(){
  for(const a of points)for(const b of points)for(const c of points)
    for(const right of [false,true])yield {a,b,c,right,expected:oracle(a,b,c,right)};
}
export function errorOrder(a,b,c,right){
  // (a+b)+(1/c) versus (1/c)+(a+b), with distinct first-fault categories.
  const sum=a+b;
  if(right&&c===0n)return ['division_by_zero'];
  if(!fits(sum))return ['integer_overflow'];
  if(c===0n)return ['division_by_zero'];
  const total=sum+1n/c;
  return fits(total)?['value',total]:['integer_overflow'];
}
