; MODEL_ONLY: one component of an atomic vector debit and reclaim.
; Assumes a valid pre-state and serial transition; not a proof of the JS host.
(set-logic QF_BV)
(declare-const cap (_ BitVec 64))
(declare-const used (_ BitVec 64))
(declare-const debit (_ BitVec 64))
(declare-const charge (_ BitVec 64))
(define-fun wide ((x (_ BitVec 64))) (_ BitVec 65) ((_ zero_extend 1) x))
(define-fun valid () Bool (bvule used cap))
(define-fun admit () Bool (and valid (bvule debit (bvsub cap used))))
(define-fun next () (_ BitVec 64) (ite admit (bvadd used debit) used))
; Debit cannot wrap or exceed capacity, and rejection preserves usage.
(push)(assert admit)(assert (distinct (wide next) (bvadd (wide used) (wide debit))))(check-sat)(pop)
(push)(assert admit)(assert (bvugt next cap))(check-sat)(pop)
(push)(assert (not admit))(assert (distinct next used))(check-sat)(pop)
; Reclaim the exact newly admitted charge, or any previously accounted charge.
(push)(assert admit)(assert (distinct (bvsub next debit) used))(check-sat)(pop)
(push)(assert valid)(assert (bvule charge used))(assert (or (bvugt (bvsub used charge) cap) (distinct (wide (bvsub used charge)) (bvsub (wide used) (wide charge)))))(check-sat)(pop)
; Witnesses: exact capacity, rejected debit, wraparound mutant.
(push)(assert admit)(assert (= next cap))(assert (distinct debit (_ bv0 64)))(check-sat)(pop)
(push)(assert valid)(assert (not admit))(check-sat)(pop)
(push)(assert valid)(assert (not admit))(assert (bvule (bvadd used debit) cap))(check-sat)(pop)
