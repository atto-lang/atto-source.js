; Abstract short-circuit contract; no compiler lowering claim.
(set-logic QF_LIA)
; Operand status: 0 false, 1 true, 2 trap. Trace counts encode whether
; the left and right operand were evaluated, in left-to-right order.
(declare-const l Int)(declare-const r Int)(declare-const isAnd Bool)
(assert (and (<= 0 l 2)(<= 0 r 2)))
(define-fun take-right () Bool (and (distinct l 2)(ite isAnd (= l 1)(= l 0))))
(define-fun result () Int (ite take-right r l))
(define-fun right-count () Int (ite take-right 1 0))
; A left trap or a short-circuit decision cannot evaluate the right operand.
(push)(assert (= l 2))(assert (or (distinct result 2)(distinct right-count 0)))(check-sat)(pop)
(push)(assert isAnd)(assert (= l 0))(assert (or (distinct result 0)(distinct right-count 0)))(check-sat)(pop)
(push)(assert (not isAnd))(assert (= l 1))(assert (or (distinct result 1)(distinct right-count 0)))(check-sat)(pop)
; When selected, a right trap is preserved exactly once.
(push)(assert take-right)(assert (= r 2))(assert (or (distinct result 2)(distinct right-count 1)))(check-sat)(pop)
; Safe omission of a proven unreachable right operand preserves the result and trace.
(push)(assert (not take-right))(assert (or (distinct result l)(distinct right-count 0)))(check-sat)(pop)
; A constant-false AND result alone does not justify skipping the left operand.
(push)(assert isAnd)(assert (= r 0))(assert (= l 2))(assert (distinct result 0))(check-sat)(pop)
; Eager evaluation and unconditional right omission each change the trace.
(push)(assert (not take-right))(assert (distinct right-count 1))(check-sat)(pop)
(push)(assert take-right)(assert (distinct right-count 0))(check-sat)(pop)
