; Ordinary loop lexical slot admission reference.
; Eight symbolic slot identities, arbitrary parent/child masks, integer values.
; Abstract model of validator scope, not a proof of compiler/runtime implementation.
(set-logic QF_AUFBV)
(declare-const active (_ BitVec 8))
(declare-const writable (_ BitVec 8))
(declare-const initialized (_ BitVec 8))
(declare-const used (_ BitVec 8))
(declare-const slot (_ BitVec 8))
(declare-const refs (_ BitVec 8))
(declare-const mutable Bool)
(declare-const values (Array (_ BitVec 8) (_ BitVec 64)))
(declare-const value (_ BitVec 64))
(define-fun subset ((a (_ BitVec 8)) (b (_ BitVec 8))) Bool (= (bvand a b) a))
(define-fun onehot ((a (_ BitVec 8))) Bool
 (and (distinct a #x00) (= (bvand a (bvsub a #x01)) #x00)))
(assert (onehot slot))
(assert (and (subset writable active) (subset active initialized) (subset initialized used)))
(define-fun canBind () Bool (and (= (bvand used slot) #x00) (subset refs active)))
(define-fun a2 () (_ BitVec 8) (ite canBind (bvor active slot) active))
(define-fun i2 () (_ BitVec 8) (ite canBind (bvor initialized slot) initialized))
(define-fun w2 () (_ BitVec 8) (ite (and canBind mutable) (bvor writable slot) writable))
(define-fun u2 () (_ BitVec 8) (ite canBind (bvor used slot) used))
(define-fun canWrite () Bool (and (subset slot active) (subset slot writable) (subset slot initialized)))
(define-fun nextValues () (Array (_ BitVec 8) (_ BitVec 64)) (ite canWrite (store values slot value) values))
; An admitted declaration preserves the invariant and initializes before exposure.
(push) (assert (not (and (subset w2 a2) (subset a2 i2) (subset i2 u2)))) (check-sat) (pop)
(push) (assert canBind) (assert (not (and (subset slot a2) (subset slot i2) (subset slot u2)))) (check-sat) (pop)
; Self-reference or previously allocated identity cannot initialize a new declaration.
(push) (assert canBind) (assert (distinct (bvand refs slot) #x00)) (check-sat) (pop)
(push) (assert canBind) (assert (distinct (bvand used slot) #x00)) (check-sat) (pop)
; An immutable new declaration never obtains write permission.
(push) (assert canBind) (assert (not mutable)) (assert (subset slot w2)) (check-sat) (pop)
; Writes require all three permissions and rejection preserves values.
(push) (assert canWrite) (assert (not (and (subset slot active) (subset slot initialized) (subset slot writable)))) (check-sat) (pop)
(push) (assert (not canWrite)) (assert (distinct nextValues values)) (check-sat) (pop)
; Child scope exit restores parent visibility and mutability; global allocation
; identities remain reserved, even after a local leaves scope.
(push) (assert canBind) (assert (or (subset slot active) (subset slot writable) (not (subset slot u2)))) (check-sat) (pop)
; A valid write updates only its target.
(declare-const other (_ BitVec 8))
(push) (assert canWrite) (assert (distinct other slot))
(assert (distinct (select nextValues other) (select values other))) (check-sat) (pop)
; Negative controls: leaking child scope, accepting self-reference, recycling an
; inactive slot, treating an immutable active slot as writable, and writing after denial.
(push) (assert canBind) (assert (subset slot a2)) (assert (not (subset slot active))) (check-sat) (pop)
(push) (assert (= (bvand used slot) #x00)) (assert (= refs slot)) (assert (not canBind)) (check-sat) (pop)
(push) (assert (subset slot used)) (assert (not (subset slot active))) (assert (not canBind)) (check-sat) (pop)
(push) (assert (subset slot active)) (assert (not (subset slot writable))) (assert (not canWrite)) (check-sat) (pop)
(push) (assert (not canWrite)) (assert (distinct (select values slot) value)) (assert (distinct (store values slot value) nextValues)) (check-sat) (pop)
