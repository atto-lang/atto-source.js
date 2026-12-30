; Abstract per-code-point compact JSON byte accounting, including JS lone surrogates.
(set-logic QF_LIA)
(declare-const cp Int)
(declare-const remaining Int)
(declare-const tail Int)
(assert (and (<= 0 cp) (<= cp 1114111) (>= remaining 0) (>= tail 0)))
(define-fun shortEscape () Bool (or (= cp 8) (= cp 9) (= cp 10) (= cp 12) (= cp 13)))
(define-fun utf16 () Int (ite (>= cp 65536) 2 1))
(define-fun cost () Int
  (ite (<= cp 31) (ite shortEscape 2 6)
    (ite (and (<= 55296 cp) (<= cp 57343)) 6
      (ite (or (= cp 34) (= cp 92)) 2
        (ite (<= cp 127) 1 (ite (<= cp 2047) 2 (ite (<= cp 65535) 3 4)))))))
; UTF-16 length is a lower bound for the emitted scalar's cost.
(push) (assert (< cost utf16)) (check-sat) (pop)
; All scalar steps have positive bounded byte cost.
(push) (assert (or (< cost 1) (> cost 6))) (check-sat) (pop)
; Subtract only after a successful comparison.
(push) (assert (<= cost remaining)) (assert (< (- remaining cost) 0)) (check-sat) (pop)
; A failed prefix cannot fit after any nonnegative suffix.
(push) (assert (> cost remaining)) (assert (<= (+ cost tail) remaining)) (check-sat) (pop)
; A lone surrogate needs six JSON bytes rather than the replacement UTF-8 cost.
(push) (assert (and (<= 55296 cp) (<= cp 57343))) (assert (= remaining 3)) (assert (> cost remaining)) (check-sat) (pop)
; A fitting prefix does not prove the whole string fits.
(push) (assert (<= cost remaining)) (assert (> (+ cost tail) remaining)) (check-sat) (pop)
