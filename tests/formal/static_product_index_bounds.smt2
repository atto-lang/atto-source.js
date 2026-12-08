; Model for compiler.mjs b1456b18ab2598662370ed71e8cfc55f1f5eb05f.
; A static aggregate holds at most 64 entries. Decimal index is parsed as a
; nonnegative mathematical integer and checked before conversion to Number.
; Every admitted integer is exactly representable (0..63); model a six-bit
; slot representation to prove absence of index aliasing after conversion.
(set-logic ALL)
(declare-const n Int)
(declare-const m Int)
(declare-const len Int)
(define-fun valid-length () Bool (and (<= 0 len) (<= len 64)))
(define-fun admitted ((i Int)) Bool (and valid-length (<= 0 i) (< i len)))
(define-fun slot ((i Int)) (_ BitVec 6) ((_ int2bv 6) i))
; No accepted index can be outside the physical 64-slot envelope.
(push)
(assert (admitted n))
(assert (or (< n 0) (>= n 64)))
(check-sat)
(pop)
; No accepted index can exist for the empty tuple.
(push)
(assert (= len 0))
(assert (admitted n))
(check-sat)
(pop)
; Conversion to even a six-bit slot is injective on admitted inputs.
(push)
(assert (admitted n))
(assert (admitted m))
(assert (distinct n m))
(assert (= (slot n) (slot m)))
(check-sat)
(pop)
; An admitted index is always smaller than 2^53 (exact JS Number integer).
(push)
(assert (admitted n))
(assert (>= n 9007199254740992))
(check-sat)
(pop)
; Mutation: checking only the narrowed slot permits a high index to alias.
(push)
(assert (= len 64))
(assert (= n 64))
(assert (= m 0))
(assert (not (admitted n)))
(assert (admitted m))
(assert (= (slot n) (slot m)))
(check-sat)
(pop)
; Mutation: replacing strict bounds with <= admits one-past-end.
(push)
(assert valid-length)
(assert (> len 0))
(assert (= n len))
(assert (<= n len))
(assert (not (admitted n)))
(check-sat)
(pop)
