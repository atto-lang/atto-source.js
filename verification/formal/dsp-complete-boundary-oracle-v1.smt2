; Canonical complete_main.atto 112a45fd94235f5bb98481e3259ed1320d777981.
; Mathematical boundary oracle, conditional on a correct truncating helper.
; Characterize its quotient by signed magnitude and a floor interval.
(set-logic QF_LIA)
(declare-const n Int)
(define-fun lo () Int (* (- 32768) n))
(define-fun hi () Int (* 32767 n))
(define-fun admitted ((s Int)) Bool (and (<= lo s) (<= s hi)))
(define-fun floorInterval ((m Int) (lower Int) (upper Int)) Bool
  (and (<= 0 m) (<= lower m) (< m upper)))
(assert (and (<= 1 n) (<= n 65536)))
; lo / n = -32768, including the minimum aggregate.
(push)
(assert (not (and (admitted lo) (floorInterval (- lo) (* 32768 n) (* 32769 n)))))
(check-sat)
(pop)
; (lo + 1) / n = -32767 under truncation toward zero.
(push)
(assert (not (and (admitted (+ lo 1)) (floorInterval (- (+ lo 1)) (* 32767 n) (* 32768 n)))))
(check-sat)
(pop)
; -1 / 1 = -1; -1 / n = 0 for n > 1.
(push)
(assert (not (and (admitted (- 1)) (ite (= n 1) (floorInterval 1 n (* 2 n)) (floorInterval 1 0 n)))))
(check-sat)
(pop)
; 0 / n = 0.
(push)
(assert (not (and (admitted 0) (floorInterval 0 0 n))))
(check-sat)
(pop)
; (hi - 1) / n = 32766.
(push)
(assert (not (and (admitted (- hi 1)) (floorInterval (- hi 1) (* 32766 n) (* 32767 n)))))
(check-sat)
(pop)
; hi / n = 32767.
(push)
(assert (not (and (admitted hi) (floorInterval hi (* 32767 n) (* 32768 n)))))
(check-sat)
(pop)
; Both neighboring out-of-range inputs must be rejected.
(push)
(assert (or (admitted (- lo 1)) (admitted (+ hi 1))))
(check-sat)
(pop)
; Mutant: use floor toward negative infinity for -1 / n, n > 1.
(push)
(assert (> n 1))
(assert (and (<= (- n) (- 1)) (< (- 1) 0) (not (floorInterval 1 n (* 2 n)))))
(check-sat)
(pop)
; Mutant: loosen the lower admission bound by one.
(push)
(assert (and (<= (- lo 1) (- lo 1)) (<= (- lo 1) hi) (not (admitted (- lo 1)))))
(check-sat)
(pop)
