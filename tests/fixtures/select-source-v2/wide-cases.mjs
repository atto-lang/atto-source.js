// Shared source programs for the JS and native select runners.
const start='pub susp fnc main(): int { val SelectPlan<int> p = SelectPlan.new<int>(); ';
const one=start+'val Channel<int> a = Channel.new<int>(1); val Channel<int> b = Channel.new<int>(1); ';
const handle='p.put(1,a); const ArmHandle h = p.arm_handle(1); ';
const finish='const Selection<int> r = await select from p; return r.value; }';
const wide=n=>{
  const ids=Array.from({length:n},(_,i)=>'c'+i);
  const channels=ids.map((id,i)=>{
    const t=i===n-1?'bool':'int';
    return 'val Channel<'+t+'> '+id+' = Channel.new<'+t+'>(1); ';
  }).join('');
  const args=ids.map((id,i)=>id+' >> val x'+i).join(',');
  const flag='x'+(n-1);
  return start+channels+'p.add_quorum(7,2,'+args+' -> { if selected('+flag+') then '+
    'if selected(x1) then if '+flag+' then return 0; fi return x1; fi return 0; fi return 0; }); '+
    'writech c1,42; writech '+ids.at(-1)+',false; '+finish;
};
export const wideCases=[
  ...[4,5,8,9,16,17,32,33,64].map(n=>({name:'quorum-'+n,source:wide(n),value:42})),
  {name:'too-wide',source:wide(65),reject:'invalid combination size'},
  {name:'stale-in-edit',source:one+handle+
    'p.edit { p.add_any(1,a >> val x,b >> val y -> 42); p.remove_arm(h); }; writech a,5; '+finish,value:42},
  {name:'foreign',source:one+'val SelectPlan<int> q = SelectPlan.new<int>(); q.put(1,b); '+
    'const ArmHandle h = q.arm_handle(1); p.put(1,a); p.remove_arm(h); writech a,42; '+finish,value:42},
  {name:'pinned',source:one+handle+'const Future<Selection<int>> f = select from p; '+
    'p.disable(1); p.enable(1); p.remove_arm(h); p.remove_arm(h); p.put(2,b); writech b,40; writech a,2; '+
    'const Selection<int> old = await f; const Selection<int> r = await select from p; return r.value + old.value; }',value:42},
  {name:'missing',source:one+'const ArmHandle h = p.arm_handle(1); '+finish,reject:'existing key'},
  {name:'empty-after-removal',source:one+handle+'p.remove_arm(h); '+finish,reject:'empty snapshot'},
  {name:'forged',source:one+'p.remove_arm(1); '+finish,reject:'identifier required'}
];
