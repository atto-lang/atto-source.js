; Two-of-three, ordered, distinct buffered receives. Model values as arbitrary
; integers (including zero). Tags are independent of the payloads. Expected:
; unsat for incorrect guarded access, sat for the rank-as-ordinal mutant.
(set-logic QF_LIA)
(declare-const a Bool)
(declare-const b Bool)
(declare-const c Bool)
(declare-const x Int)
(declare-const y Int)
(declare-const z Int)
(declare-const tx Bool)
(declare-const ty Bool)
(declare-const tz Bool)
(assert (>= (+ (ite a 1 0) (ite b 1 0) (ite c 1 0)) 2))
(define-fun first () Int (ite a 0 1))
(define-fun second () Int (ite (and a b) 1 2))
(define-fun val ((i Int)) Int (ite (= i 0) x (ite (= i 1) y z)))
(define-fun tag ((i Int)) Bool (ite (= i 0) tx (ite (= i 1) ty tz)))
(declare-const source Int)
(assert (and (<= 0 source) (< source 3)))
(define-fun hit () Bool (or (= source first) (= source second)))
(define-fun committed () Bool
  (ite (= source 0) a (ite (= source 1) b (and c (not (and a b))))))
(define-fun found () Int (ite (= source first) first second))
(push)
(assert (or (distinct hit committed)
            (and hit (or (distinct (val found) (val source))
                         (distinct (tag found) (tag source))))))
(check-sat)
(pop)
; Zero from ordinal 1 at compact rank 0 is present. Decoding as source 0
; can silently apply the wrong type even when the value fits both types.
(assert (and (not a) (= source 1) hit (= y 0) (distinct (tag 0) (tag found))))
(check-sat)
