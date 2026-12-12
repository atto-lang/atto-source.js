//! Bounded abstract STOP model. Not scheduler or memory-model refinement.
#[derive(Clone, Copy)]
struct State {
    q: i32, r: i32, d: i32, o: i32, done: i32, retired: i32,
    w: i32, p: i32, returned: bool,
}
fn valid(s: State, accepted: i32, capacity: i32, carriers: i32) -> bool {
    [s.q,s.r,s.d,s.o,s.done,s.retired,s.w,s.p].iter().all(|x| *x>=0)
        && s.q<=capacity && s.w<=carriers && s.r+s.p<=s.w
        && s.q+s.r+s.d+s.o+s.done+s.retired==accepted
        && (!s.returned || (s.q==0 && s.d==0))
}
fn rank(s: State) -> i32 {
    2*s.q+s.r+s.d+s.o+s.w+s.p+i32::from(!s.returned)
}
fn physical(s: State) -> bool { s.q+s.r+s.d+s.o+s.w+s.p==0 }
fn edges(s: State) -> [Option<State>;9] {
    [
        (s.q>0 && s.p>0).then(|| State{q:s.q-1,r:s.r+1,p:s.p-1,..s}),
        (s.q>0 && !s.returned).then(|| State{q:s.q-1,d:s.d+1,..s}),
        (s.q>0).then(|| State{q:s.q-1,o:s.o+1,..s}),
        (s.d>0).then(|| State{d:s.d-1,retired:s.retired+1,..s}),
        (s.o>0).then(|| State{o:s.o-1,retired:s.retired+1,..s}),
        (s.r>0).then(|| State{r:s.r-1,done:s.done+1,..s}),
        (s.p>0).then(|| State{p:s.p-1,..s}),
        (s.w>s.r+s.p).then(|| State{w:s.w-1,..s}),
        (!s.returned && s.q==0 && s.d==0).then(|| State{returned:true,..s}),
    ]
}
fn run() -> (u64,u64,u64,[u64;9]) {
    let mut states=0; let mut transitions=0; let mut returned_not_physical=0;
    let mut kinds=[0;9];
    for accepted in 0..=8 { for capacity in 1..=4 { for carriers in 1..=4 {
        for q in 0..=accepted.min(capacity) { for r in 0..=accepted-q {
        for d in 0..=accepted-q-r { for o in 0..=accepted-q-r-d {
        for done in 0..=accepted-q-r-d-o {
            let retired=accepted-q-r-d-o-done;
            for w in r..=carriers { for p in 0..=w-r { for returned in [false,true] {
                let s=State{q,r,d,o,done,retired,w,p,returned};
                if !valid(s,accepted,capacity,carriers) { continue; }
                states+=1;
                let rs=rank(s); let next=edges(s);
                assert!(rs>=0);
                assert_eq!(next.iter().any(Option::is_some),rs>0);
                assert_eq!(rs==0,physical(s)&&returned);
                assert!(!physical(s)||done+retired==accepted);
                if returned&&!physical(s) { returned_not_physical+=1; }
                for (i,t) in next.into_iter().enumerate() {
                    if let Some(t)=t {
                        transitions+=1; kinds[i]+=1;
                        assert!(valid(t,accepted,capacity,carriers));
                        assert!(rank(t)<rs);
                        assert!(!physical(s)||physical(t));
                        assert!(!returned||t.returned);
                        assert!(t.q<=q);
                    }
                }
            }}}
        }}}}}
    }}}
    assert_eq!((states,transitions,returned_not_physical),(255826,995310,35716));
    assert!(kinds.iter().all(|x|*x>0));
    (states,transitions,returned_not_physical,kinds)
}
fn main() {
    let (states,transitions,returned_not_physical,kinds)=run();
    println!("STOP_BOUNDED_PASS states={states} transitions={transitions} returned_not_physical={returned_not_physical} kinds={kinds:?}");
}
#[cfg(test)]
mod tests {
    #[test] fn full_census() { super::run(); }
}
