; Abstract finite export-set and namespace identity model.
; Bit 0 is `then`; bit 1 is `init`. Other bits represent ordinary names.
; Hash equality is an external premise, not a cryptographic proof.
(set-logic QF_BV)
(declare-const declared (_ BitVec 8))
(declare-const actual (_ BitVec 8))
(declare-const substitute (_ BitVec 8))
(declare-const digest_ok Bool)
(declare-const functions_ok Bool)
(declare-const callable_then Bool)
(assert (=> callable_then (distinct (bvand actual #x01) #x00)))
(define-fun names_ok () Bool (= (bvand declared #x03) #x00))
(define-fun observed () (_ BitVec 8) actual)
(define-fun admit () Bool (and digest_ok names_ok functions_ok (= observed declared)))
(define-fun direct_observed () (_ BitVec 8) (ite callable_then substitute actual))
; No accepted namespace has reserved or undeclared exports.
(push) (assert (and admit (distinct (bvand actual #x03) #x00))) (check-sat) (pop)
(push) (assert (and admit (distinct (bvand actual (bvnot declared)) #x00))) (check-sat) (pop)
; No missing declared export, hash mismatch or non-function export is accepted.
(push) (assert (and admit (distinct (bvand declared (bvnot actual)) #x00))) (check-sat) (pop)
(push) (assert (and admit (not digest_ok))) (check-sat) (pop)
(push) (assert (and admit (not functions_ok))) (check-sat) (pop)
; Controls: honest admission, forged direct namespace, subset-only check mutant.
(push) (assert (and admit (= declared #x04))) (check-sat) (pop)
(push) (assert (and digest_ok names_ok functions_ok callable_then (= direct_observed declared) (not admit))) (check-sat) (pop)
(push) (assert (and digest_ok names_ok functions_ok (= (bvand declared actual) declared) (distinct actual declared) (not admit))) (check-sat) (pop)
