; Arbitrary indexed independent lanes; not a proof of a concurrent dispatcher.
(set-logic QF_ABV)
(define-sort U () (_ BitVec 32))
(define-sort State () (Array U U))
(define-fun next ((p U) (e U)) U
 (ite (and (= p #x00000000) (= e #x00000000)) #x00000001
 (ite (and (= p #x00000001) (= e #x00000001)) #x00000002
 (ite (and (= p #x00000001) (= e #x00000002)) #x00000005
 (ite (and (= p #x00000002) (= e #x00000003)) #x00000003
 (ite (and (= p #x00000003) (= e #x00000004)) #x00000004
 (ite (and (= p #x00000003) (= e #x00000005)) #x00000005 p)))))))
(define-fun apply ((s State) (i U) (e U)) State (store s i (next (select s i) e)))
(declare-const s State)
(declare-const i U)
(declare-const j U)
(declare-const k U)
(declare-const e U)
(declare-const f U)
; Any non-selected lane is unchanged.
(push) (assert (distinct i k)) (assert (distinct (select (apply s i e) k) (select s k))) (check-sat) (pop)
; Any two distinct lanes commute as entire arrays.
(push) (assert (distinct i j)) (assert (distinct (apply (apply s i e) j f) (apply (apply s j f) i e))) (check-sat) (pop)
; Pointwise preservation of phase validity gives an induction step.
(push) (assert (bvule (select s k) #x00000005)) (assert (bvugt (select (apply s i e) k) #x00000005)) (check-sat) (pop)
; Terminal phase cannot be altered even by an event addressed to it.
(push) (assert (or (= (select s k) #x00000004) (= (select s k) #x00000005))) (assert (distinct (select (apply s i e) k) (select s k))) (check-sat) (pop)
; Same-lane events need not commute; an aliased dispatch must not be reordered.
(push) (assert (= i j)) (assert (distinct (apply (apply s i e) j f) (apply (apply s j f) i e))) (check-sat) (pop)
; A broadcast to a second lane violates the frame condition.
(push) (assert (distinct i k)) (assert (distinct (select (apply (apply s i e) k e) k) (select s k))) (check-sat) (pop)
