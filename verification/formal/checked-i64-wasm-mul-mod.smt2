; Mathematical lemmas for wrapped multiplication guard and Euclidean modulus.
; M=2^64, H=2^63. The quotient-cell model assumes exact arithmetic and
; Wasm truncation; this is not an instruction-stream refinement proof.
(set-logic QF_LIA)
(define-fun H () Int 9223372036854775808)
(define-fun M () Int 18446744073709551616)
(declare-const p Int)
(declare-const w Int)
(declare-const d Int)
(declare-const r Int)
(declare-const k Int)
(define-fun in64 ((x Int)) Bool (and (<= (- H) x) (< x H)))
; If wrapped product and exact product differ, their distance is at least M.
; If dividing the wrapped product by |b| yields the original quotient, its
; distance from the exact product is strictly less than |b| <= H.
(push)
(assert (and (in64 w) (<= 1 d) (<= d H)
 (or (>= (- w p) M) (>= (- p w) M))
 (< (- d) (- w p)) (< (- w p) d)))
(check-sat)
(pop)
; In-range product cannot have a distinct in-range representative modulo M.
(push)
(assert (and (in64 p) (in64 w) (= (- w p) (* M k)) (distinct p w)))
(check-sat)
(pop)
; Positive divisor and negative remainder: adjusted result is representable.
(push)
(assert (and (<= 1 d) (< d H) (< (- d) r) (< r 0)))
(assert (not (and (<= 0 (+ r d)) (< (+ r d) d) (in64 (+ r d)))))
(check-sat)
(pop)
; Negative divisor, including MIN: avoid materializing abs(MIN) in i64.
(push)
(assert (and (<= (- H) d) (< d 0) (< d r) (< r 0)))
(assert (not (and (<= 0 (- r d)) (< (- r d) (- d)) (in64 (- r d)))))
(check-sat)
(pop)
; Nonnegative remainder is already canonical and representable.
(push)
(assert (and (<= 1 d) (<= d H) (<= 0 r) (< r d)))
(assert (not (in64 r)))
(check-sat)
(pop)
; Mutants: unchecked multiplication wrap and skipped negative correction.
(push)
(assert (= p H)) (assert (= w (- H))) (assert (= (- w p) (* M k)))
(assert (not (in64 p))) (assert (in64 w))
(check-sat)
(pop)
(push)
(assert (= d (- H))) (assert (= r (- 1)))
(assert (< d r)) (assert (< r 0))
(check-sat)
(pop)
