; Pure scalar operands; checked sum and division by zero have distinct diagnostics.
; The final addition can also overflow. This does not model arbitrary effects.
(set-logic QF_LIA)
(define-fun lo () Int (- 9223372036854775808))
(define-fun hi () Int 9223372036854775807)
(define-fun fits ((x Int)) Bool (and (<= lo x) (<= x hi)))
(declare-const a Int)
(declare-const b Int)
(declare-const c Int)
(assert (and (fits a) (fits b) (fits c)))
(define-fun sum () Int (+ a b))
; 1/c truncates toward zero for all nonzero signed i64 c.
(define-fun q () Int (ite (= c 1) 1 (ite (= c (- 1)) (- 1) 0)))
(define-fun total () Int (+ sum q))
; 0 value, 1 overflow, 2 division by zero.
(define-fun left () Int (ite (not (fits sum)) 1 (ite (= c 0) 2 (ite (fits total) 0 1))))
(define-fun right () Int (ite (= c 0) 2 (ite (not (fits sum)) 1 (ite (fits total) 0 1))))
(push) (assert (distinct (distinct left right) (and (= c 0) (not (fits sum))))) (check-sat) (pop)
(push) (assert (= left 0)) (assert (or (not (= right 0)) (not (fits total)))) (check-sat) (pop)
(push) (assert (not (= c 0))) (assert (distinct left right)) (check-sat) (pop)
(push) (assert (= left 1)) (assert (= right 2)) (check-sat) (pop)
(push) (assert (= left 2)) (assert (= right 2)) (check-sat) (pop)
(push) (assert (= left 0)) (assert (= right 0)) (check-sat) (pop)
