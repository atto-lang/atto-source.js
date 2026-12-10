; Abstract incarnation-scoped dispatch; not an implementation or authentication proof.
(set-logic QF_ABV)
(define-sort U () (_ BitVec 32))
(define-sort Cell () (_ BitVec 64))
(define-sort State () (Array U Cell))
(define-fun gen ((c Cell)) U ((_ extract 63 32) c))
(define-fun phase ((c Cell)) U ((_ extract 31 0) c))
(define-fun next ((p U) (e U)) U
 (ite (and (= p #x00000000) (= e #x00000000)) #x00000001
 (ite (and (= p #x00000001) (= e #x00000001)) #x00000002
 (ite (and (= p #x00000001) (= e #x00000002)) #x00000005
 (ite (and (= p #x00000002) (= e #x00000003)) #x00000003
 (ite (and (= p #x00000003) (= e #x00000004)) #x00000004
 (ite (and (= p #x00000003) (= e #x00000005)) #x00000005 p)))))))
(define-fun dispatch ((s State) (i U) (g U) (e U)) State
 (let ((c (select s i)))
  (ite (= (gen c) g) (store s i (concat g (next (phase c) e))) s)))
; Proposed conservative policy: only confirmed instances restart, never wrap.
(define-fun restart ((s State) (i U)) State
 (let ((c (select s i)))
  (ite (and (= (phase c) #x00000004) (distinct (gen c) #xffffffff))
    (store s i (concat (bvadd (gen c) #x00000001) #x00000000)) s)))
(declare-const s State)
(declare-const i U)
(declare-const j U)
(declare-const g U)
(declare-const e U)
(declare-const f U)
; A stale event has no effect anywhere.
(push) (assert (distinct g (gen (select s i)))) (assert (distinct (dispatch s i g e) s)) (check-sat) (pop)
; The exact pre-restart generation is stale after a successful restart.
(push) (assert (distinct (restart s i) s)) (assert (distinct (dispatch (restart s i) i (gen (select s i)) e) (restart s i))) (check-sat) (pop)
; Exhausted generations and quarantined instances do not restart.
(push) (assert (= (gen (select s i)) #xffffffff)) (assert (distinct (restart s i) s)) (check-sat) (pop)
(push) (assert (= (phase (select s i)) #x00000005)) (assert (distinct (restart s i) s)) (check-sat) (pop)
; Successful restart strictly increases generation and starts at phase zero.
(push) (assert (distinct (restart s i) s)) (assert (not (and (bvugt (gen (select (restart s i) i)) (gen (select s i))) (= (phase (select (restart s i) i)) #x00000000)))) (check-sat) (pop)
; A restart and a dispatch to distinct indices commute.
(push) (assert (distinct i j)) (assert (distinct (restart (dispatch s j g e) i) (dispatch (restart s i) j g e))) (check-sat) (pop)
; Nonvacuity: a fresh claim changes phase after a successful restart.
(push) (assert (distinct (restart s i) s)) (assert (distinct (dispatch (restart s i) i (gen (select (restart s i) i)) #x00000000) (restart s i))) (check-sat) (pop)
; Mutant without generation comparison accepts an old claim after restart.
(push) (assert (distinct (restart s i) s)) (assert (distinct (store (restart s i) i (concat (gen (select (restart s i) i)) (next (phase (select (restart s i) i)) #x00000000))) (restart s i))) (check-sat) (pop)
; Mutant wrapping generation can recreate a previously issued zero generation.
(push) (assert (= (gen (select s i)) #xffffffff)) (assert (= (bvadd (gen (select s i)) #x00000001) #x00000000)) (check-sat) (pop)
