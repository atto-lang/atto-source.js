//! Bounded abstract STOP enumeration; not implementation refinement.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct State {
    q: i32, r: i32, d: i32, o: i32, done: i32, retired: i32,
    w: i32, p: i32, returned: bool,
}
impl State {
    fn valid(self, accepted: i32, capacity: i32, carriers: i32) -> bool {
        [self.q,self.r,self.d,self.o,self.done,self.retired,self.w,self.p]
            .iter().all(|&v| v >= 0)
            && self.q <= capacity && self.w <= carriers && self.r + self.p <= self.w
            && self.q + self.r + self.d + self.o + self.done + self.retired == accepted
            && (!self.returned || (self.q == 0 && self.d == 0))
    }
    fn rank(self) -> i32 {
        2*self.q+self.r+self.d+self.o+self.w+self.p+if self.returned {0} else {1}
    }
    fn shortest_rank(self) -> i32 { self.rank()-self.q.min(self.p) }
    fn physical(self) -> bool {
        self.q+self.r+self.d+self.o+self.w+self.p == 0
    }
    fn edges(self) -> [Option<State>; 9] {
        let s = self;
        [
            (s.q>0 && s.p>0).then(|| State {q:s.q-1,r:s.r+1,p:s.p-1,..s}),
            (s.q>0 && !s.returned).then(|| State {q:s.q-1,d:s.d+1,..s}),
            (s.q>0).then(|| State {q:s.q-1,o:s.o+1,..s}),
            (s.d>0).then(|| State {d:s.d-1,retired:s.retired+1,..s}),
            (s.o>0).then(|| State {o:s.o-1,retired:s.retired+1,..s}),
            (s.r>0).then(|| State {r:s.r-1,done:s.done+1,..s}),
            (s.p>0).then(|| State {p:s.p-1,..s}),
            (s.w>s.r+s.p).then(|| State {w:s.w-1,..s}),
            (!s.returned && s.q==0 && s.d==0).then(|| State {returned:true,..s}),
        ]
    }
}
const KINDS: [&str;9] = ["claim","remove-own","remove-other","settle-own",
    "settle-other","finish","abandon","exit","return-own"];
const EXPECTED: [u64;9] = [62986,114974,114974,136383,162303,88818,139218,139218,36436];
#[derive(Default,Debug)]
struct Census { states:u64, transitions:u64, returned_not_physical:u64, kinds:[u64;9], exact_paths:u64 }
fn compositions(total:i32, i:usize, slots:&mut [i32;6], visit:&mut impl FnMut([i32;6])) {
    if i==5 {
        slots[i]=total;
        visit(*slots);
    } else {
        for first in 0..=total {
            slots[i]=first;
            compositions(total-first,i+1,slots,visit);
        }
    }
}
fn observe(s:State, accepted:i32, capacity:i32, carriers:i32, c:&mut Census) {
    if !s.valid(accepted,capacity,carriers) {return;}
    c.states+=1;
    let rank=s.rank();
    let edges=s.edges();
    assert!(rank>=0 && rank<=accepted+accepted.min(capacity)+2*carriers+1,"rank bound {s:?}");
    assert_eq!(edges.iter().any(Option::is_some),rank>0,"progress {s:?}");
    assert_eq!(rank==0,s.physical()&&s.returned,"terminal {s:?}");
    assert!(!s.physical() || s.done+s.retired==accepted,"conservation {s:?}");
    if s.returned && !s.physical() {c.returned_not_physical+=1;}
    for (i,t) in edges.into_iter().enumerate() {
        if let Some(t)=t {
            c.transitions+=1; c.kinds[i]+=1;
            assert!(t.valid(accepted,capacity,carriers),"invariant {s:?} -> {t:?}");
            assert_eq!(rank-t.rank(),if i==0 {2} else {1},"rank {s:?} -> {t:?}");
            assert!((0..=1).contains(&(s.shortest_rank()-t.shortest_rank())),"shortest rank {s:?} -> {t:?}");
            assert!(!s.physical()||t.physical(),"physical stable");
            assert!(!s.returned||t.returned,"return stable");
            assert!(t.q<=s.q,"late publication");
        }
    }
    // Every complete trace has length between R-min(q,p) and R:
    // R loses 1 or 2 per step, shortest_rank loses at most 1.
    // Construct every intermediate length by taking k claims then only
    // unit-decrement transitions. No time or concrete runtime claim.
    for k in 0..=s.q.min(s.p) {
        let mut cursor=s;
        let mut length=0;
        for _ in 0..k {
            cursor=cursor.edges()[0].expect("enabled claim");
            length+=1;
        }
        while cursor.rank()>0 {
            let next=cursor.edges().into_iter().skip(1).flatten().next()
                .expect("enabled unit-decrement successor");
            assert_eq!(next.rank(),cursor.rank()-1);
            cursor=next;
            length+=1;
            assert!(length<=rank);
        }
        assert!(cursor.physical()&&cursor.returned);
        assert_eq!(length,rank-k);
        c.exact_paths+=1;
    }
}
fn enumerate()->Census {
    let mut c=Census::default();
    for accepted in 0..=8 {
        for capacity in 1..=4 {
            for carriers in 1..=4 {
                compositions(accepted,0,&mut [0;6],&mut |[q,r,d,o,done,retired]| {
                    if q>capacity {return;}
                    for w in r..=carriers {
                        for p in 0..=w-r {
                            for returned in [false,true] {
                                observe(State{q,r,d,o,done,retired,w,p,returned},
                                    accepted,capacity,carriers,&mut c);
                            }
                        }
                    }
                });
            }
        }
    }
    c
}
fn main() {
    let c=enumerate();
    assert_eq!((c.states,c.transitions,c.returned_not_physical),(255826,995310,35716));
    assert_eq!(c.kinds,EXPECTED);
    assert_eq!(c.exact_paths,332372);
    println!("STOP_EXACT_INTERVAL_PASS paths=332372 ABSTRACT_ONLY");
    assert_eq!(c.kinds.iter().sum::<u64>(),c.transitions);
    for (name,count) in KINDS.iter().zip(c.kinds) {println!("{name}={count}");}
    println!("STOP_ENUMERATION_PASS states={} transitions={} returned_not_physical={} kinds=9 ABSTRACT_ONLY",
        c.states,c.transitions,c.returned_not_physical);
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_census_and_intervals() {
        let c=enumerate();
        assert_eq!((c.states,c.transitions,c.returned_not_physical),(255826,995310,35716));
        assert_eq!(c.kinds,EXPECTED);
        assert_eq!(c.exact_paths,332372);
    }
    #[test]
    fn terminal_and_return_are_distinct() {
        let s=State{q:0,r:0,d:0,o:1,done:0,retired:0,w:0,p:0,returned:true};
        assert!(s.valid(1,1,1));
        assert!(!s.physical());
        assert_eq!(s.rank(),1);
        let t=s.edges()[4].unwrap();
        assert!(t.physical()&&t.returned);
        assert_eq!(t.rank(),0);
        assert!(t.edges().iter().all(Option::is_none));
    }
    #[test]
    fn no_claim_without_precheck_or_queue() {
        let s=State{q:1,r:0,d:0,o:0,done:0,retired:0,w:1,p:0,returned:false};
        assert!(s.edges()[0].is_none());
        let t=State{q:0,p:1,..s};
        assert!(t.edges()[0].is_none());
        assert!(t.edges()[7].is_none());
    }
}
