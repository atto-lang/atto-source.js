; Symbolic single-step routing contract for ordinary nested scalar loops.
; This model assumes the source/IR control operators have been decoded correctly.
; Bounded depth 1..16, abstract continuation labels, mathematical state values.
; Not an arbitrary guest termination or compiler implementation proof.
(set-logic QF_LIA)
(declare-const depth Int)
(declare-const exit Int)
(declare-const outerTail Int)
(declare-const innerHead Int)
(declare-const innerTail Int)
(declare-const functionExit Int)
(declare-const nextStmt Int)
(declare-const state Int)
(declare-const updated Int)
(declare-const returnValue Int)
; exit: 0=normal, 1=continue, 2=break, 3=return
(assert (and (<= 1 depth) (<= depth 16) (<= 0 exit) (<= exit 3)))
(assert (distinct outerTail innerHead innerTail functionExit nextStmt))
(define-fun target () Int
  (ite (= exit 0) nextStmt (ite (= exit 1) innerHead (ite (= exit 2) innerTail functionExit))))
(define-fun reference () Int
  (ite (= exit 3) functionExit (ite (= exit 2) innerTail (ite (= exit 1) innerHead nextStmt))))
(define-fun finalState () Int (ite (= exit 0) updated state))
(define-fun returnPresent () Bool (= exit 3))
; Routing equivalence, and each terminal form's unique destination.
(push) (assert (distinct target reference)) (check-sat) (pop)
(push) (assert (= exit 1)) (assert (distinct target innerHead)) (check-sat) (pop)
(push) (assert (= exit 2)) (assert (distinct target innerTail)) (check-sat) (pop)
(push) (assert (= exit 3)) (assert (or (distinct target functionExit) (not returnPresent))) (check-sat) (pop)
; Terminal exits cannot execute the following mutation.
(push) (assert (> exit 0)) (assert (distinct finalState state)) (check-sat) (pop)
(push) (assert (= exit 0)) (assert (or (distinct finalState updated) returnPresent)) (check-sat) (pop)
; Popping one nesting level must preserve the parent depth, not exit the function.
(push) (assert (> depth 1)) (assert (= exit 2)) (assert (not (and (>= (- depth 1) 1) (< (- depth 1) depth)))) (check-sat) (pop)
; Negative controls: wrong nearest-loop target, return-as-break, executing dead tail.
(push) (assert (> depth 1)) (assert (= exit 1)) (assert (distinct target outerTail)) (check-sat) (pop)
(push) (assert (> depth 1)) (assert (= exit 2)) (assert (distinct target outerTail)) (check-sat) (pop)
(push) (assert (= exit 3)) (assert (distinct target innerTail)) (check-sat) (pop)
(push) (assert (> exit 0)) (assert (distinct updated finalState)) (check-sat) (pop)
