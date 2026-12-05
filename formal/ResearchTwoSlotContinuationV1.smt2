; Two-slot continuation abstraction: pending and executing share physical credits.
; Serialized atomic steps, authenticated per-slot identities assumed. No memory-order proof.
(set-logic QF_LIA)
(declare-const lim Int)
(declare-const g Int)
(declare-const p Int)
(declare-const q Int)
(declare-const closed Bool)
(declare-const op Int)
(declare-const left Bool)
(declare-const auth Bool)
(declare-const ticket Int)
; 0 idle, 1 pending, 2 executing. op: register, claim, cancel, release, advance, close.
(define-fun inv ((a Int) (b Int) (n Int) (c Bool)) Bool
 (and (<= 0 a 2) (<= 0 b 2) (<= 1 n lim) (=> c (and (distinct a 1) (distinct b 1)))))
(define-fun selected () Int (ite left p q))
(define-fun peer () Int (ite left q p))
(define-fun reg () Bool (and (= op 0) (not closed) (= selected 0)))
(define-fun claim () Bool (and (= op 1) (not closed) (= selected 1) auth (= ticket g)))
(define-fun cancel () Bool (and (= op 2) (= selected 1) auth (= ticket g)))
(define-fun release () Bool (and (= op 3) (= selected 2) auth))
(define-fun advance () Bool (and (= op 4) (not closed) (distinct p 2) (distinct q 2) (< g lim) (= ticket g)))
(define-fun seal () Bool (and (= op 5) (not closed)))
(define-fun local () Int (ite reg 1 (ite claim 2 (ite (or cancel release) 0 selected))))
(define-fun global ((s Int)) Int (ite (and (or advance seal) (= s 1)) 0 s))
(define-fun p2 () Int (global (ite left local p)))
(define-fun q2 () Int (global (ite left q local)))
(define-fun g2 () Int (ite advance (+ g 1) g))
(define-fun closed2 () Bool (or closed seal))
(define-fun charge ((s Int)) Int (ite (= s 0) 0 1))
(define-fun executing ((s Int)) Int (ite (= s 2) 1 0))
(assert (>= lim 1))
(assert (inv p q g closed))
(assert (and (<= 0 op 5)))
; 1 initial; 2 invariant; 3 bounded physical credit.
(push) (assert (not (inv 0 0 1 false))) (check-sat) (pop)
(push) (assert (not (inv p2 q2 g2 closed2))) (check-sat) (pop)
(push) (assert (> (+ (charge p2) (charge q2)) 2)) (check-sat) (pop)
; 4 peer unchanged for local operations; 5 generation never wraps or regresses.
(push) (assert (< op 4)) (assert (distinct (ite left q2 p2) peer)) (check-sat) (pop)
(push) (assert (or (< g2 g) (> g2 lim))) (check-sat) (pop)
; 6 advance leaves no physical leases and invalidates pending work.
(push) (assert advance) (assert (or (distinct p2 0) (distinct q2 0))) (check-sat) (pop)
; 7 stale generation cannot claim or cancel; 8 close retains executing credit.
(push) (assert (or (= op 1) (= op 2))) (assert (distinct ticket g)) (assert (or (distinct p2 p) (distinct q2 q))) (check-sat) (pop)
(push) (assert seal) (assert (distinct (+ (executing p2) (executing q2)) (+ (executing p) (executing q)))) (check-sat) (pop)
; 9 exhausted generation cannot advance; 10 close with a live lease cannot retire.
(push) (assert (= g lim)) (assert advance) (check-sat) (pop)
(push) (assert seal) (assert (> (+ (executing p) (executing q)) 0)) (assert (and closed2 (= p2 0) (= q2 0))) (check-sat) (pop)
; Mutations: clear executing credit on close, ignore running peer on advance,
; and omit generation check on claim. Each has a concrete satisfiable witness.
(push) (assert seal) (assert (= p 2)) (assert (distinct (executing 0) (executing p))) (check-sat) (pop)
(push) (assert (= op 4)) (assert (not closed)) (assert (= p 0)) (assert (= q 2)) (assert (< g lim)) (assert (= ticket g)) (assert (not advance)) (check-sat) (pop)
(push) (assert (= op 1)) (assert left) (assert (= p 1)) (assert (not closed)) (assert auth) (assert (<= 1 ticket)) (assert (< ticket g)) (assert (not claim)) (check-sat) (pop)
