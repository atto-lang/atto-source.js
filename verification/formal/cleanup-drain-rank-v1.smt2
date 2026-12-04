; Abstract two-frame drain: LIFO drop, empty-frame pop, exact rank decrease.
; Assumes atomic successful drop/pop; no runtime, scheduling or destructor proof.
(set-logic QF_LIA)
(declare-const depth Int)
(declare-const outer Int)
(declare-const inner Int)
(declare-const op Int)
(define-fun inv ((d Int) (a Int) (b Int)) Bool
  (and (<= 0 d) (<= d 2) (>= a 0) (>= b 0)
       (=> (< d 2) (= b 0)) (=> (= d 0) (= a 0))))
(define-fun top () Int (ite (= depth 2) inner outer))
(define-fun drop () Bool (and (= op 0) (> depth 0) (> top 0)))
(define-fun popframe () Bool (and (= op 1) (> depth 0) (= top 0)))
(define-fun d2 () Int (ite popframe (- depth 1) depth))
(define-fun a2 () Int (ite (and drop (= depth 1)) (- outer 1) outer))
(define-fun b2 () Int (ite (and drop (= depth 2)) (- inner 1) inner))
(define-fun rank () Int (+ depth outer inner))
(define-fun rank2 () Int (+ d2 a2 b2))
(assert (inv depth outer inner))
; Induction and nonnegative ranking.
(push) (assert (not (inv d2 a2 b2))) (check-sat) (pop)
(push) (assert (< rank 0)) (check-sat) (pop)
(push) (assert (or drop popframe)) (assert (distinct rank2 (- rank 1))) (check-sat) (pop)
; Terminal iff rank zero; admitted progress always exists if nonterminal.
(push) (assert (distinct (= rank 0) (= depth 0))) (check-sat) (pop)
(push) (assert (> rank 0)) (assert (not (or (and (> depth 0) (> top 0)) (and (> depth 0) (= top 0))))) (check-sat) (pop)
; Denied transitions preserve all state.
(push) (assert (not (or drop popframe))) (assert (or (distinct depth d2) (distinct outer a2) (distinct inner b2))) (check-sat) (pop)
; Inner drain leaves outer captures alone.
(push) (assert (= depth 2)) (assert (distinct outer a2)) (check-sat) (pop)
; No live frame may be popped before its captures are drained.
(push) (assert (> top 0)) (assert popframe) (check-sat) (pop)
; No terminal drop or pop; no increase in capture count.
(push) (assert (= depth 0)) (assert (or drop popframe)) (check-sat) (pop)
(push) (assert (> (+ a2 b2) (+ outer inner))) (check-sat) (pop)
; Exact single capture per drop; pop does not drop a capture.
(push) (assert drop) (assert (distinct (+ a2 b2) (- (+ outer inner) 1))) (check-sat) (pop)
(push) (assert popframe) (assert (distinct (+ a2 b2) (+ outer inner))) (check-sat) (pop)
; Witnesses against premature pop, outer-first drop, and duplicate drop rules.
(push) (assert (= depth 2)) (assert (> inner 0)) (assert (not (inv 1 outer inner))) (check-sat) (pop)
(push) (assert (= depth 2)) (assert (> inner 0)) (assert (> outer 0)) (assert (= op 0)) (assert (distinct (- outer 1) a2)) (check-sat) (pop)
(push) (assert drop) (assert (> top 1)) (assert (distinct (- rank 2) rank2)) (check-sat) (pop)
