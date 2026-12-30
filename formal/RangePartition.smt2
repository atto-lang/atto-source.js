; MODEL_ONLY: two ordered adjacent closed signed-i64 intervals.
; Widen before adding one; no assumptions about parser or emitted code.
(set-logic QF_BV)
(declare-const a (_ BitVec 64))
(declare-const b (_ BitVec 64))
(declare-const c (_ BitVec 64))
(declare-const d (_ BitVec 64))
(declare-const x (_ BitVec 64))
(define-fun MIN () (_ BitVec 64) #x8000000000000000)
(define-fun MAX () (_ BitVec 64) #x7fffffffffffffff)
(define-fun widen ((v (_ BitVec 64))) (_ BitVec 65) ((_ sign_extend 1) v))
(define-fun successor ((v (_ BitVec 64))) (_ BitVec 65) (bvadd (widen v) (_ bv1 65)))
(define-fun valid () Bool (and (bvsle a b) (bvsle c d)))
(define-fun left () Bool (and (bvsle a x) (bvsle x b)))
(define-fun right () Bool (and (bvsle c x) (bvsle x d)))
(define-fun adjacent () Bool (= (successor b) (widen c)))
(define-fun ordered () Bool (bvslt b c))
(define-fun gap () Bool (bvslt (successor b) (widen c)))
; Adjacency implies disjointness, exact union, no boundary gap.
(push)(assert valid)(assert adjacent)(assert (not ordered))(check-sat)(pop)
(push)(assert valid)(assert adjacent)(assert (and left right))(check-sat)(pop)
(push)(assert valid)(assert adjacent)(assert (distinct (or left right) (and (bvsle a x) (bvsle x d))))(check-sat)(pop)
(push)(assert valid)(assert adjacent)(assert (= a MIN))(assert (= d MAX))(assert (not (or left right)))(check-sat)(pop)
; A genuine gap has a concrete representable missing successor.
(push)(assert valid)(assert gap)(assert (= x ((_ extract 63 0) (successor b))))(assert (or left right))(check-sat)(pop)
; Inclusive endpoint equality is overlap, not adjacency.
(push)(assert valid)(assert (= b c))(assert (= x b))(assert (not (and left right)))(check-sat)(pop)
; Widened MAX successor is greater than every signed i64, never a valid next lower bound.
(push)(assert (= b MAX))(assert (bvsle (successor b) (widen x)))(check-sat)(pop)
; Defect controls: wrapping successor, inclusive overlap accepted, gap ignored.
(push)(assert (= b MAX))(assert (= c MIN))(assert (= (bvadd b (_ bv1 64)) c))(assert (not adjacent))(check-sat)(pop)
(push)(assert valid)(assert (= b c))(assert (= x b))(assert (and left right))(check-sat)(pop)
(push)(assert valid)(assert gap)(assert (= x ((_ extract 63 0) (successor b))))(assert (not (or left right)))(check-sat)(pop)
; Positive control: exact two-range partition, arbitrary subject selected uniquely.
(push)(assert valid)(assert adjacent)(assert (= a MIN))(assert (= d MAX))(assert (xor left right))(check-sat)(pop)
; Singletons at consecutive boundaries are valid.
(push)(assert valid)(assert (= a b))(assert (= c d))(assert adjacent)(check-sat)(pop)
