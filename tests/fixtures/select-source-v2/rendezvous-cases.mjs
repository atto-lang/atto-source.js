const prefix='pub susp fnc main(): int { val Channel<int> a = Channel.new<int>(1); val SelectPlan<int> p = SelectPlan.new<int>(); ';
const wait='const Future<Selection<int>> f = select live from p; ';
const zero='val Channel<int> z = Channel.new<int>(0); ';
const plans=zero+'val SelectPlan<int> q = SelectPlan.new<int>(); p.put_write(1,z,40); q.put(2,z); ';
const group=zero+'val Channel<int> b = Channel.new<int>(0); val Channel<int> c = Channel.new<int>(0); ';
const flexible='p.put_write(1,z,1); p.put_write(2,b,2); '+wait;
const all='const Future<int> r = select<int> { when<all>(z >> val x,b >> val y) -> x + y; }; ';
const finish='await f; const int result = await r; return result;';
export const rendezvousCases=[
  [plans+wait+'const Selection<int> r = await select from q; await f; return r.value + r.key;', {value:42}],
  [plans+'const Future<Selection<int>> reader = select from q; await select from p; '+
    'const Selection<int> r = await reader; return r.value + r.key;', {value:42}],
  [zero+'const Future<int> reader = select<int> { case z >> val x -> x + 2; }; '+
    'writech z,40; const int v = await reader; return v;', {value:42}],
  [zero+'writech z,42; p.put(1,z); await select from p; return 0;', {error:'E_LIVE_WRITE_WOULD_BLOCK'}],
  [plans+wait+'f.cancel(); const Future<Selection<int>> reader = select from q; writech z,42; '+
    'await reader; await f; return 0;', {error:'E_SELECT_CANCELLED'}],
  [plans+wait+'p.remove(1); const Future<Selection<int>> reader = select from q; '+
    'p.put_write(1,z,42); await f; const Selection<int> r = await reader; return r.value;', {value:42}],
  [plans+'p.put(2,z); p.put_after(42,0); const Selection<int> r = await select from p; return r.key;', {value:42}],
  [plans+'p.put_after(3,0); await select from p; q.put_after(42,0); '+
    'const Selection<int> r = await select from q; return r.key;', {value:42}],
  [zero+'p.add_all(1,z,a); '+wait+'writech a,40; writech z,2; '+
    'const Selection<int> r = await f; return r.value_at(0) + r.value_at(1);',{value:42}],
  [zero+'p.put_write(1,z,40); '+wait+'writech a,2; '+
    'const int v = await select<int> { upon<all>(a >> val x,z >> val y) -> x + y; }; await f; return v;', {value:42}],
  [zero+'writech a,42; p.add_all(1,z,a); p.put_after(2,0); await select from p; '+
    'p.clear(); p.put(3,a); const Selection<int> r = await select from p; return r.value;', {value:42}],
  [group+'p.add_quorum(1,2,b,a,z); '+wait+'writech a,40; writech z,2; '+
    'const Selection<int> hit = await f; return hit.value_at(0) + hit.ordinal_at(1);',{value:42}],
  [zero+'p.add_all(1,z,a); '+wait+'writech a,42; f.cancel(); '+
    'p.clear(); p.put(3,a); const Selection<int> r = await select from p; await f; return r.value;', {error:'E_SELECT_CANCELLED'}],
  [group+all+flexible+'writech z,40; '+finish,{value:42}],
  [group+flexible+all+'writech z,40; '+finish,{value:42}],
  [group+flexible+'const int v = await select<int> { case<any>(z >> val x,b >> val y) -> 42; }; await f; return v;', {value:42}],
  [group+'val SelectPlan<int> q = SelectPlan.new<int>(); q.add_quorum(7,2,z,b,c); '+
    'const Future<Selection<int>> r = select live from q; p.put_write(1,c,2); '+wait+
    'writech z,40; const Selection<int> hit = await r; await f; return hit.value_at(0) + hit.ordinal_at(1);',{value:42}],
  [group+'const Future<int> r = select<int> { upon<all>(z >> val x,b >> val y) -> x + y; }; '+
    'writech z,40; const int result = await r; return result;', {error:'E_LIVE_WRITE_WOULD_BLOCK'}],
].map(([body,expected])=>({source:prefix+body+' }',...expected}));
