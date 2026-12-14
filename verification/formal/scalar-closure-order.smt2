; Four-node abstract closure ordering. Edges are consumer -> provider.
; Ranks represent positions in a complete dependency-first lock.
; This checks a bounded model, not the JS implementation or SHA-256.
(set-logic QF_LIA)
(declare-const a Int)
(declare-const b Int)
(declare-const c Int)
(declare-const d Int)
(assert (and (<= 0 a) (< a 4) (<= 0 b) (< b 4)
             (<= 0 c) (< c 4) (<= 0 d) (< d 4)))
(define-fun unique () Bool (distinct a b c d))
(define-fun diamond () Bool (and (< b a) (< c a) (< d b) (< d c)))
; A complete diamond puts the shared provider first and root last.
(push) (assert (and unique diamond (distinct d 0))) (check-sat) (pop)
(push) (assert (and unique diamond (distinct a 3))) (check-sat) (pop)
; Self, mutual and longer dependency cycles cannot be topologically ordered.
(push) (assert (< a a)) (check-sat) (pop)
(push) (assert (and (< a b) (< b a))) (check-sat) (pop)
(push) (assert (and (< b a) (< c b) (< d c) (< a d))) (check-sat) (pop)
; Controls: valid diamond, both sibling orders, a missing-edge mutant.
(push) (assert (and unique diamond (< b c))) (check-sat) (pop)
(push) (assert (and unique diamond (< c b))) (check-sat) (pop)
(push) (assert (and unique (< b a) (< c b) (< d c) (not (< a d)))) (check-sat) (pop)
