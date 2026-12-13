; Abstract independent-lane commutation, not a distributed scheduler proof.
(set-logic QF_BV)
(define-sort U () (_ BitVec 32))
(define-fun next ((p U) (e U)) U
  (ite (and (= p #x00000000) (= e #x00000000)) #x00000001
  (ite (and (= p #x00000001) (= e #x00000001)) #x00000002
  (ite (and (= p #x00000001) (= e #x00000002)) #x00000005
  (ite (and (= p #x00000002) (= e #x00000003)) #x00000003
  (ite (and (= p #x00000003) (= e #x00000004)) #x00000004
  (ite (and (= p #x00000003) (= e #x00000005)) #x00000005 p)))))))
(define-fun product ((p U) (q U) (lane Bool) (e U)) (_ BitVec 64)
  (ite lane (concat (next p e) q) (concat p (next q e))))
(define-fun apply ((s (_ BitVec 64)) (lane Bool) (e U)) (_ BitVec 64)
  (product ((_ extract 63 32) s) ((_ extract 31 0) s) lane e))
(declare-const p U)
(declare-const q U)
(declare-const e U)
(declare-const f U)
(define-fun initial () (_ BitVec 64) (concat p q))
(define-fun left () (_ BitVec 64) (apply (apply initial true e) false f))
(define-fun right () (_ BitVec 64) (apply (apply initial false f) true e))
(assert (and (bvule p #x00000005) (bvule q #x00000005)))
(push) (assert (distinct left right)) (check-sat) (pop)
(push) (assert (distinct ((_ extract 31 0) (apply initial true e)) q)) (check-sat) (pop)
(push) (assert (distinct ((_ extract 63 32) (apply initial false f)) p)) (check-sat) (pop)
(push) (assert (or (bvugt ((_ extract 63 32) left) #x00000005) (bvugt ((_ extract 31 0) left) #x00000005))) (check-sat) (pop)
; Broadcast mutation and event-lane swap mutation must be observable.
(push) (assert (distinct (concat (next p e) (next q e)) (apply initial true e))) (check-sat) (pop)
(push) (assert (distinct (apply initial false e) (apply initial true e))) (check-sat) (pop)
