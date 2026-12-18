; MODEL_ONLY: signed i64 budget guard, wide arithmetic oracle, and mutants.
; Exact signed input domain, including rejected operands. Not compiler refinement.
(set-logic QF_BV)
(set-option :timeout 10000)
(declare-const u (_ BitVec 64))
(declare-const n (_ BitVec 64))
(declare-const b (_ BitVec 64))
(define-fun guard () Bool
  (and (bvsge b (_ bv1 64)) (bvsle b (_ bv2147483647 64))
       (bvsge u (_ bv0 64)) (bvsle u b) (bvsge n (_ bv1 64))))
(define-fun target () Bool (and guard (bvsle n (bvsub b u))))
(define-fun oracle () Bool
  (and guard (bvsle (bvadd ((_ sign_extend 1) u) ((_ sign_extend 1) n))
                     ((_ sign_extend 1) b))))
; The guard is the only path that performs subtraction.
(push 1)
(assert guard)
(assert (not (= ((_ sign_extend 1) (bvsub b u))
                (bvsub ((_ sign_extend 1) b) ((_ sign_extend 1) u)))))
(check-sat)
(pop 1)
; No disagreement over any signed i64 input triple, including rejected inputs.
(push 1)
(assert (xor target oracle))
(check-sat)
(pop 1)
; Mutation: replacing <= by < loses equality cases.
(push 1)
(assert (xor (and guard (bvslt n (bvsub b u))) oracle))
(check-sat)
(pop 1)
; Mutation: unchecked wrapped u+n can accept overflow.
(push 1)
(assert (xor (and guard (bvsle (bvadd u n) b)) oracle))
(check-sat)
(pop 1)
; Positive admission and rejected guarded input are both reachable.
(push 1)
(assert target)
(check-sat)
(pop 1)
(push 1)
(assert guard)
(assert (not target))
(check-sat)
(pop 1)
