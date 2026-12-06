//! Exhaustive bounded reference model; not concrete scheduler refinement.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct State { q:i32,r:i32,d:i32,o:i32,done:i32,retired:i32,w:i32,p:i32,returned:bool }
impl State {
    fn valid(self, accepted:i32, capacity:i32, carriers:i32)->bool {
        [self.q,self.r,self.d,self.o,self.done,self.retired,self.w,self.p].iter().all(|&x|x>=0)
            && self.q<=capacity && self.w<=carriers && self.r+self.p<=self.w
            && self.q+self.r+self.d+self.o+self.done+self.retired==accepted
            && (!self.returned || (self.q==0 && self.d==0))
    }
    fn rank(self)->i32 { 2*self.q+self.r+self.d+self.o+self.w+self.p+i32::from(!self.returned) }
    fn physical(self)->bool { self.q+self.r+self.d+self.o+self.w+self.p==0 }
    fn successors(self)->[Option<Self>;9] {
        let s=self;
        [
            (s.q>0 && s.p>0).then(||Self{q:s.q-1,r:s.r+1,p:s.p-1,..s}),
            (s.q>0 && !s.returned).then(||Self{q:s.q-1,d:s.d+1,..s}),
            (s.q>0).then(||Self{q:s.q-1,o:s.o+1,..s}),
            (s.d>0).then(||Self{d:s.d-1,retired:s.retired+1,..s}),
            (s.o>0).then(||Self{o:s.o-1,retired:s.retired+1,..s}),
            (s.r>0).then(||Self{r:s.r-1,done:s.done+1,..s}),
            (s.p>0).then(||Self{p:s.p-1,..s}),
            (s.w>s.r+s.p).then(||Self{w:s.w-1,..s}),
            (!s.returned && s.q==0 && s.d==0).then(||Self{returned:true,..s}),
        ]
    }
}
fn enumerate()->([u64;3],[u64;9]) {
    let mut counts=[0;3]; let mut kinds=[0;9];
    for accepted in 0..=8 { for capacity in 1..=4 { for carriers in 1..=4 {
        for q in 0..=accepted.min(capacity) { for r in 0..=accepted-q {
        for d in 0..=accepted-q-r { for o in 0..=accepted-q-r-d {
        for done in 0..=accepted-q-r-d-o {
            let retired=accepted-q-r-d-o-done;
            for w in r..=carriers { for p in 0..=w-r { for returned in [false,true] {
                let s=State{q,r,d,o,done,retired,w,p,returned};
                if !s.valid(accepted,capacity,carriers) {continue}
                counts[0]+=1;
                let rank=s.rank(); let edges=s.successors();
                assert!(rank>=0,"negative rank {s:?}");
                assert_eq!(edges.iter().any(Option::is_some),rank>0,"progress {s:?}");
                assert_eq!(rank==0,s.physical()&&returned,"terminal {s:?}");
                assert!(!s.physical()||done+retired==accepted,"conservation {s:?}");
                if returned && !s.physical() {counts[2]+=1;}
                for (kind,edge) in edges.into_iter().enumerate() { if let Some(t)=edge {
                    counts[1]+=1; kinds[kind]+=1;
                    assert!(t.valid(accepted,capacity,carriers),"invariant {s:?} -> {t:?}");
                    assert!(t.rank()<rank,"rank {s:?} -> {t:?}");
                    assert!(!s.physical()||t.physical(),"physical stable");
                    assert!(!returned||t.returned,"return stable");
                    assert!(t.q<=q,"no late publication");
                }}
            }}}
        }}}}}
    }}}
    assert_eq!(counts,[255826,995310,35716]);
    assert!(kinds.iter().all(|&n|n>0));
    (counts,kinds)
}
fn main() {
    let (c,k)=enumerate();
    println!("STOP_BOUNDED_PASS states={} transitions={} returned_not_physical={} kinds={k:?} ABSTRACT_ONLY",c[0],c[1],c[2]);
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn exact_census(){let (c,k)=enumerate();assert_eq!(c,[255826,995310,35716]);assert_eq!(k.iter().sum::<u64>(),995310);}
    #[test] fn terminal(){let s=State{q:0,r:0,d:0,o:0,done:1,retired:0,w:0,p:0,returned:true};assert!(s.valid(1,1,1));assert_eq!(s.rank(),0);assert!(s.successors().iter().all(Option::is_none));}
    #[test] fn return_not_retirement(){let s=State{q:0,r:1,d:0,o:0,done:0,retired:0,w:1,p:0,returned:false};let t=s.successors()[8].unwrap();assert!(t.returned&&!t.physical());assert!(t.rank()<s.rank());}
}
