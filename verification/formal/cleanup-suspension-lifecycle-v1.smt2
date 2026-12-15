; Abstract sequential capture lifecycle; no scheduler or destructor execution claim.
; phase: 0 building, 1 running, 2 suspended, 3 draining, 4 terminal.
; op: 0 init, 1 arm, 2 suspend, 3 wake, 4 cancel, 5 return,
;     6 init failure, 7 drop, 8 finish. fresh is an abstract generation check.
(set-logic QF_LIA)
(declare-const cap Int)
(declare-const p Int)
(declare-const n Int)
(declare-const op Int)
(declare-const fresh Bool)
(define-fun inv ((q Int) (k Int)) Bool
  (and (>= cap 0) (<= 0 q) (<= q 4) (<= 0 k) (<= k cap)
       (=> (or (= q 1) (= q 2)) (= k cap))
       (=> (= q 4) (= k 0))))
(define-fun admitted () Bool
  (or (and (= op 0) (= p 0) (< n cap))
      (and (= op 1) (= p 0) (= n cap))
      (and (= op 2) (= p 1))
      (and (= op 3) (= p 2) fresh)
      (and (= op 4) (<= 0 p) (<= p 2))
      (and (= op 5) (= p 1))
      (and (= op 6) (= p 0))
      (and (= op 7) (= p 3) (> n 0))
      (and (= op 8) (= p 3) (= n 0))))
(define-fun p2 () Int
  (ite (not admitted) p
    (ite (= op 1) 1 (ite (= op 2) 2 (ite (= op 3) 1
    (ite (or (= op 4) (= op 5) (= op 6)) 3 (ite (= op 8) 4 p)))))))
(define-fun n2 () Int
  (ite (and admitted (= op 0)) (+ n 1)
    (ite (and admitted (= op 7)) (- n 1) n)))
(define-fun released () Int (ite (and admitted (= op 7)) (- n 1) (- 1)))
(assert (inv p n))
; 1 induction: every transition preserves the invariant.
(push) (assert (not (inv p2 n2))) (check-sat) (pop)
; 2 denied operations stutter without release.
(push) (assert (not admitted)) (assert (or (distinct p p2) (distinct n n2) (distinct released (- 1)))) (check-sat) (pop)
; 3 partial capture initialization cannot publish.
(push) (assert (= p 0)) (assert (< n cap)) (assert (= op 1)) (assert admitted) (check-sat) (pop)
; 4 suspension and wake preserve capture inventory.
(push) (assert admitted) (assert (or (= op 2) (= op 3))) (assert (distinct n n2)) (check-sat) (pop)
; 5 stale wake cannot resume.
(push) (assert (= p 2)) (assert (= op 3)) (assert (not fresh)) (assert (distinct p2 2)) (check-sat) (pop)
; 6 cancellation enters draining without dropping or resurrecting captures.
(push) (assert (= op 4)) (assert admitted) (assert (or (distinct p2 3) (distinct n n2) (distinct released (- 1)))) (check-sat) (pop)
; 7 initialization failure retains the initialized prefix for rollback.
(push) (assert (= op 6)) (assert admitted) (assert (or (distinct p2 3) (distinct n n2))) (check-sat) (pop)
; 8 each drop removes exactly one top ordinal.
(push) (assert (= op 7)) (assert admitted) (assert (or (distinct released (- n 1)) (distinct n2 (- n 1)) (distinct p2 3))) (check-sat) (pop)
; 9 no finish while captures remain.
(push) (assert (= p 3)) (assert (> n 0)) (assert (= op 8)) (assert admitted) (check-sat) (pop)
; 10 terminal is absorbing.
(push) (assert (= p 4)) (assert (or (distinct p2 4) (distinct n2 0) admitted)) (check-sat) (pop)
; 11 no new capture after building.
(push) (assert (> p 0)) (assert (> n2 n)) (check-sat) (pop)
; 12 no release outside draining.
(push) (assert (distinct p 3)) (assert (>= released 0)) (check-sat) (pop)
; Four satisfiable witness conditions for weakened rules (not implementation mutants).
(push) (assert (= p 0)) (assert (< n cap)) (assert (= op 1)) (assert (not (inv 1 n))) (check-sat) (pop)
(push) (assert (= p 2)) (assert (= op 3)) (assert (not fresh)) (assert (distinct p 1)) (check-sat) (pop)
(push) (assert (= p 3)) (assert (> n 0)) (assert (= op 8)) (assert (not (inv 4 n))) (check-sat) (pop)
(push) (assert (= p 3)) (assert (> n 1)) (assert (= op 7)) (assert (distinct (- n 2) n2)) (check-sat) (pop)
