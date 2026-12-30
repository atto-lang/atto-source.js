const prefix='pub susp fnc main(): int { val Channel<int> a = Channel.new<int>(1); val SelectPlan<int> p = SelectPlan.new<int>(); ';
const wait='const Future<Selection<int>> f = select live from p; ';
const zero='val Channel<int> z = Channel.new<int>(0); ';
const plans=zero+'val SelectPlan<int> q = SelectPlan.new<int>(); p.put_write(1,z,40); q.put(2,z); ';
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
  [zero+'p.add_all(1,z,a); await select from p; return 0;', {reject:'unbuffered compound group'}],
  [zero+'const int v = await select<int> { upon<all>(z >> val x,a >> val y) -> x + y; }; return v;',
    {reject:'unbuffered compound group'}],
].map(([body,expected])=>({source:prefix+body+' }',...expected}));
