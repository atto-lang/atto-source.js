; Abstract two nested literal cleanup regions; host faults follow existing JS hosted defer policy.
; Not a proof of guest code generation, actor destruction, or arbitrary finally.
(set-logic QF_BV)
(declare-const pending (_ BitVec 3))
(declare-const value (_ BitVec 64))
(declare-const inner-fail Bool)
(declare-const outer-fail Bool)
; 0 success, 1 overflow, 2 zero, 3 throw, 4 raise, 5 panic, 6 host fault.
(assert (bvule pending #b110))
(define-fun settle ((s (_ BitVec 3)) (fail Bool)) (_ BitVec 3) (ite fail #b110 s))
(define-fun status () (_ BitVec 3) (settle (settle pending inner-fail) outer-fail))
(define-fun trace () (_ BitVec 4) (concat #b01 #b10))
(define-fun prior () (_ BitVec 64) #x0123456789abcdef)
(define-fun publish () (_ BitVec 64) (ite (= status #b000) value prior))
(push) (assert (not inner-fail)) (assert (not outer-fail)) (assert (distinct status pending)) (check-sat) (pop)
(push) (assert (or inner-fail outer-fail)) (assert (distinct status #b110)) (check-sat) (pop)
(push) (assert (distinct trace #b0110)) (check-sat) (pop)
(push) (assert (distinct status #b000)) (assert (distinct publish prior)) (check-sat) (pop)
(push) (assert (= pending #b000)) (assert (not inner-fail)) (assert (not outer-fail)) (assert (distinct publish value)) (check-sat) (pop)
(push) (assert (= status #b110)) (assert (or (= status #b001) (= status #b010) (= status #b011))) (check-sat) (pop)
; Witnesses for skipping outer cleanup, ignoring host fault, or publishing on error.
(push) (assert inner-fail) (assert (distinct trace #b0001)) (check-sat) (pop)
(push) (assert outer-fail) (assert (distinct pending #b110)) (assert (distinct status pending)) (check-sat) (pop)
(push) (assert (distinct status #b000)) (assert (distinct value prior)) (check-sat) (pop)
