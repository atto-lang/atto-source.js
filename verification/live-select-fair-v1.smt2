; JS ReadEngine.poll, unchanged ordered generation, 1..256 arms.
; A continuously enabled target must commit when visited. If a different
; arm wins at offset w, it occurs strictly before that target in this scan.
; A cancelled wait or miss leaves the cursor unchanged. The bound counts
; committed wins, not time, scheduled turns, or changes of membership.
(set-logic QF_LIA)
(declare-const n Int)
(declare-const cursor Int)
(declare-const target Int)
(declare-const w Int)
(assert (and (<= 1 n) (<= n 256) (<= 0 cursor) (< cursor n)
             (<= 0 target) (< target n)))
(define-fun wrap ((i Int)) Int (ite (>= i n) (- i n) i))
(define-fun distance ((i Int)) Int
  (ite (>= target i) (- target i) (+ n (- target i))))
(define-fun rank () Int (distance cursor))
; Inductive rank bounds for every normalized cursor.
(push)
(assert (not (and (<= 0 rank) (< rank n) (= (wrap (+ cursor rank)) target))))
(check-sat)
(pop)
(assert (and (<= 0 w) (<= w rank)))
(define-fun winner () Int (wrap (+ cursor w)))
(define-fun next () Int (wrap (+ winner 1)))
; A non-target win reduces distance by exactly w+1.
(push)
(assert (not (= winner target)))
(assert (not (and (<= 0 next) (< next n)
                  (= (distance next) (- rank w 1)) (< (distance next) rank))))
(check-sat)
(pop)
; The bound is tight when each intervening arm wins immediately.
(push)
(assert (and (= n 256) (= cursor 0) (= target 255) (= w 0) (= rank 255)
             (= (distance next) 254)))
(check-sat)
(pop)
; Mutation control: keeping the stale cursor permits non-progress.
(push)
(assert (and (not (= winner target)) (>= (distance cursor) rank)))
(check-sat)
(pop)
