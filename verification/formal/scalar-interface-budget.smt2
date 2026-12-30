; Scalar ABI v2 descriptor-walk node bound. Each entry consumes four
; nodes (record, name, params array, result), plus one per parameter.
; Assume complete, exact, bounded metadata inventory; not a JS heap proof.
(set-logic QF_LIA)
(declare-const entries Int)
(declare-const params Int)
(define-fun valid () Bool (and (<= 0 entries) (<= entries 128)
 (<= 0 params) (<= params (* 128 entries))))
(define-fun nodes () Int (+ 1 (* 4 entries) params))
; No well-formed metadata exceeds 16897 visited nodes.
(push) (assert valid) (assert (> nodes 16897)) (check-sat) (pop)
; The one-unit array key reserve is sufficient for any valid suffix.
(declare-const visited Int)
(declare-const remainingValues Int)
(declare-const arrayElements Int)
(push)
(assert valid)
(assert (and (<= 0 visited) (<= 0 arrayElements) (<= arrayElements remainingValues)
 (= (+ visited remainingValues) nodes)))
(assert (> (+ arrayElements 1) (- 16898 visited)))
(check-sat)
(pop)
; Maximum shape is reachable; reducing the cap below it would reject it.
(push) (assert valid) (assert (= nodes 16897)) (check-sat) (pop)
; Mutation: dropping the per-entry parameter cap admits an oversized shape.
(push) (assert (= entries 128)) (assert (> params (* 128 entries)))
(assert (> nodes 16897)) (check-sat) (pop)
