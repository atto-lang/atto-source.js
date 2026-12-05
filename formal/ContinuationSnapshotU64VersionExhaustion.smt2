; Append to ContinuationSnapshotArbitration.smt2.
; Finite nonwrapping version with fail-closed admission at exhaustion.
; Retirement, settlement and close remain available even at the ceiling.
; Atomic coherent snapshots, no reset/reopen, fixed sibling charge; no hardware CAS proof.
(define-fun ceiling () Int 18446744073709551615)
(assert (<= ver ceiling))
(define-fun f-enabled () Bool
  (and enabled (or (and (distinct op 0) (distinct op 1)) (< ver ceiling))))
(define-fun f-a2 () Int (ite (and f-enabled (or (= op 0) (= op 2) (= op 4))) (+ a 1) a))
(define-fun f-b2 () Int (ite (and f-enabled (or (= op 1) (= op 3) (= op 5))) (+ b 1) b))
(define-fun f-closed2 () Bool (or closed (and f-enabled (= op 6))))
(define-fun f-v2 () Int (ite (and f-enabled (< ver ceiling)) (+ ver 1) ver))
(define-fun f-old () Bool
  (and (may-admit a b closed chooseA) (= f-v2 ver) (< f-v2 ceiling) (= (ite chooseA f-a2 f-b2) 0)))
(define-fun f-fresh () Bool (and (< f-v2 ceiling) (may-admit f-a2 f-b2 f-closed2 chooseA)))
(define-fun f-a3 () Int (ite (and f-old chooseA) 1 f-a2))
(define-fun f-b3 () Int (ite (and f-old (not chooseA)) 1 f-b2))
(define-fun f-v3 () Int (+ f-v2 (ite f-old 1 0)))
(define-fun f-fa () Int (ite (and f-fresh chooseA) 1 f-a2))
(define-fun f-fb () Int (ite (and f-fresh (not chooseA)) 1 f-b2))
; 17-20: invariant, monotonic ceiling, closed state, denied stutter.
(push)(assert (not (valid f-a2 f-b2 f-v2)))(check-sat)(pop)
(push)(assert (or (< f-v2 ver) (> f-v2 ceiling)))(check-sat)(pop)
(push)(assert closed)(assert (not f-closed2))(check-sat)(pop)
(push)(assert (not f-enabled))(assert (or (distinct a f-a2) (distinct b f-b2) (distinct closed f-closed2) (distinct ver f-v2)))(check-sat)(pop)
; 21-24: no admission at exhaustion, old or fresh commit, or stale acceptance.
(push)(assert (= ver ceiling))(assert f-enabled)(assert (or (= op 0) (= op 1)))(check-sat)(pop)
(push)(assert (= f-v2 ceiling))(assert f-old)(check-sat)(pop)
(push)(assert (= f-v2 ceiling))(assert f-fresh)(check-sat)(pop)
(push)(assert f-enabled)(assert f-old)(check-sat)(pop)
; 25-28: composed capacity and version safety; terminal work never needs new version credit.
(push)(assert (not (and (valid f-a3 f-b3 f-v3) (<= f-v3 ceiling))))(check-sat)(pop)
(push)(assert (not (and (valid f-fa f-fb (+ f-v2 (ite f-fresh 1 0))) (<= (+ f-v2 (ite f-fresh 1 0)) ceiling))))(check-sat)(pop)
(push)(assert (= ver ceiling))(assert enabled)(assert (<= 2 op 6))(assert (not f-enabled))(check-sat)(pop)
(push)(assert f-closed2)(assert (or f-old f-fresh))(check-sat)(pop)
; 29-32: reachable-style feasibility controls (invariant-state witnesses).
(push)(assert (= ver (- ceiling 1)))(assert (= op 0))(assert f-enabled)(assert (= f-v2 ceiling))(assert (not f-fresh))(check-sat)(pop)
(push)(assert (= ver ceiling))(assert (= op 2))(assert f-enabled)(assert (= f-a2 2))(assert (= (busy a b) (busy f-a2 f-b2)))(check-sat)(pop)
(push)(assert (= ver ceiling))(assert (= op 4))(assert f-enabled)(assert (= f-a2 3))(assert (= (busy f-a2 f-b2) (- (busy a b) 1)))(check-sat)(pop)
(push)(assert (= ver ceiling))(assert (= op 6))(assert f-enabled)(assert f-closed2)(check-sat)(pop)
