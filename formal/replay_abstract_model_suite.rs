//! Shared, fail-closed replay for twenty-two unchanged abstract conformance models.
use std::{fs, io::Write, process::{Command, Stdio}};
struct Mutation { name: &'static str, old: &'static str, new: &'static str, queries: &'static [usize] }
struct Spec { key: &'static str, model: &'static str, hash: &'static str, expected: &'static [&'static str], first_only: bool, mutations: &'static [Mutation] }
const SPECS: &[Spec] = &[
    Spec { key: "topology", model: "formal/AttachedStateTopologyInduction.smt2", hash: "dca3eff1c8fc1544e0d66e3819273890f1fe53aa", expected: &["unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "sat", "sat", "sat", "sat", "sat", "sat"], first_only: false, mutations: &[Mutation { name: "duplicate-owner", old: "(= oc 1) ov (= ac 1) av", new: "(>= oc 1) ov (= ac 1) av", queries: &[3] },
        Mutation { name: "duplicate-attachment", old: "(= ac 1) av))", new: "(>= ac 1) av))", queries: &[4] },
        Mutation { name: "foreign-owner", old: "(ite (and localOwner canonical) 1 0)", new: "(ite canonical 1 0)", queries: &[6] },
        Mutation { name: "foreign-attachment", old: "(ite (and localAttachment schemaOK) 1 0)", new: "(ite schemaOK 1 0)", queries: &[7] },
        Mutation { name: "ignore-owner-kind", old: "(= oc 1) ov (= ac 1) av", new: "(= oc 1) (= ac 1) av", queries: &[3] },
        Mutation { name: "ignore-pins", old: "(and pinsOK scopeOK complete (= oc 1) ov (= ac 1) av)", new: "(and scopeOK complete (= oc 1) ov (= ac 1) av)", queries: &[5] },
        Mutation { name: "incomplete-scan", old: "(and pinsOK scopeOK complete (= oc 1) ov (= ac 1) av)", new: "(and pinsOK scopeOK (= oc 1) ov (= ac 1) av)", queries: &[5] }] },
    Spec { key: "stride", model: "formal/CheckedI32WidenedStrideArithmetic.smt2", hash: "f1116ec682692242a018c793eec4465fe2540914", expected: &["unsat", "unsat", "unsat", "unsat", "unsat", "sat", "sat", "sat", "unsat", "unsat", "sat"], first_only: false, mutations: &[Mutation { name: "narrow_negation_bound", old: "(> delta 2147483648)", new: "(> delta 2147483647)", queries: &[1] },
        Mutation { name: "missing_product_lower_bound", old: "(<= q p)", new: "true", queries: &[3] },
        Mutation { name: "missing_remainder_upper_bound", old: "(< r m)", new: "true", queries: &[4] },
        Mutation { name: "cap_65", old: "(<= k 64)", new: "(<= k 65)", queries: &[9] },
        Mutation { name: "narrow_terminal_sum", old: "(> (+ s (* k delta)) 139586437119)", new: "(> (+ s (* k delta)) 139586437118)", queries: &[10] }] },
    Spec { key: "shift", model: "formal/CheckedSignedShiftDistance.smt2", hash: "4be17c5a3704bfd9ea4a2f4c5f998959fbbb334c", expected: &["guard_equivalence", "unsat", "negative_never_admitted", "unsat", "safe_count_is_in_range", "unsat", "admitted_count_preserved", "unsat", "arithmetic_shift_sign_complement", "unsat", "arithmetic_shift_sign_preserved", "unsat", "mutant_mask_invalid_count", "sat", "mutant_signed_upper_bound_only", "sat", "mutant_logical_instead_of_arithmetic", "sat", "mutant_inclusive_64", "sat"], first_only: false, mutations: &[] },
    Spec { key: "pool", model: "formal/MultiPoolConservation.smt2", hash: "2eec03f636f7a82736cc265b12da7601c0a1c9ff", expected: &["unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "sat", "sat", "sat", "sat"], first_only: true, mutations: &[Mutation { name: "omit_second_capacity", old: "(<= y (- (select cap j) (select used j)))", new: "true", queries: &[7] },
        Mutation { name: "omit_second_release", old: "(<= y (select used j))", new: "true", queries: &[8] },
        Mutation { name: "allow_alias", old: "(distinct i j)", new: "true", queries: &[9] },
        Mutation { name: "drop_second_update", old: "(store (store used i (+ (select used i) delta1)) j (+ (select used j) delta2))", new: "(store used i (+ (select used i) delta1))", queries: &[5] },
        Mutation { name: "ignore_denial", old: "delta2)) used))", new: "delta2)) (store used i (+ (select used i) 1))))", queries: &[3] }] },
    Spec { key: "child", model: "formal/TransactionalChildOwnership.smt2", hash: "07bc3cfefe2e448ddb37e207273ff8e3ccb3fb69", expected: &["unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "sat", "sat", "sat", "sat", "sat"], first_only: false, mutations: &[Mutation { name: "missing_rollback", old: "(ite committed stagedLife false)", new: "stagedLife", queries: &[2, 8] },
        Mutation { name: "detach_before_commit", old: "(and adopt (not committed))", new: "false", queries: &[2, 8, 9] },
        Mutation { name: "notify_before_commit", old: "(define-fun notice () Bool (and adopt committed observer (= oldOther 0)))", new: "(define-fun notice () Bool (and adopt observer (= oldOther 0)))", queries: &[2, 6] },
        Mutation { name: "publish_before_reason", old: "(and reasonReady (distinct failure 1))", new: "(distinct failure 1)", queries: &[5, 11] }] },
    Spec { key: "deadline", model: "formal/DeadlineLosingReservationInduction.smt2", hash: "3bf17b8ba18aff09ca518368d52bd490688a2fbb", expected: &["unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "sat", "sat", "sat", "sat"], first_only: false, mutations: &[Mutation { name: "ignore_timer_debt", old: "(and terminal (not retired) (= debt 0)", new: "(and terminal (not retired) (= other 0)", queries: &[2, 4] },
        Mutation { name: "allow_stale_reserve", old: "(and (not terminal) (= timer 0)", new: "(and (= timer 0)", queries: &[2, 5] },
        Mutation { name: "allow_double_settlement", old: "(and terminal (= timer 1)", new: "(and terminal (or (= timer 1) (= timer 2))", queries: &[2, 6] }] },
    Spec { key: "initializer", model: "formal/CheckedScalarInitializerSequence.smt2", hash: "14b918682b35846d0236dd311521507badd2051d", expected: &["unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "sat", "sat", "sat", "sat", "sat", "sat", "sat", "sat"], first_only: false, mutations: &[Mutation { name: "skip-trap", old: "(ite active (ite ssa-ok (- 1) k) first)", new: "(ite active (- 1) first)", queries: &[3] },
        Mutation { name: "commit-overflow", old: "(ite ssa-ok (store b k w) b)", new: "(ite active (store b k w) b)", queries: &[8] },
        Mutation { name: "wrong-destination", old: "(ite ssa-ok (store b k w) b)", new: "(ite ssa-ok (store b l w) b)", queries: &[4] },
        Mutation { name: "replace-prior-trap", old: "(ite active (ite ssa-ok (- 1) k) first)", new: "(ite active (ite ssa-ok (- 1) k) k)", queries: &[7] },
        Mutation { name: "wrong-right-operand", old: "(define-fun y () Int (raw sub (select b l) (select b r)))", new: "(define-fun y () Int (raw sub (select b l) (select b l)))", queries: &[4] },
        Mutation { name: "no-wrap-correction", old: "(define-fun w () Int (wrap y))", new: "(define-fun w () Int y)", queries: &[1] }] },
    Spec { key: "receipt", model: "formal/PhysicalReceiptAccountingInduction.smt2", hash: "01344bb3338c21d6270051920912a97db76a0e2d", expected: &["unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "sat", "sat", "sat", "sat", "sat"], first_only: false, mutations: &[Mutation { name: "complete_without_finishing", old: "(owner s) true failure (delivered s)", new: "(owner s) false failure (delivered s)", queries: &[2] },
        Mutation { name: "drop_callback_credit", old: "(bad s) true (ite (= (owner s) 0) (err s) (credit s))", new: "(bad s) true (ite (= (owner s) 0) 0 (credit s))", queries: &[3] },
        Mutation { name: "duplicate_snapshot_credit", old: "(bad s) true (ite (= (owner s) 0) (err s) (credit s))", new: "(bad s) true (+ (credit s) (err s))", queries: &[3] },
        Mutation { name: "retire_leaves_active", old: "(mk true (published s) (ite (= (owner s) 0) 2 (owner s))", new: "(mk true (published s) (owner s)", queries: &[4] },
        Mutation { name: "publish_loses_snapshot_credit", old: "(ite (= (owner s) 2) (err s) (credit s))))", new: "(credit s)))", queries: &[5] },
        Mutation { name: "publish_before_completion", old: "(and (retired s) (not (published s)) (=> (= (owner s) 2) (finished s))))", new: "(and (retired s) (not (published s))))", queries: &[5] },
        Mutation { name: "callback_before_completion", old: "(and (finished s) (not (delivered s))))", new: "(not (delivered s)))", queries: &[3] }] },
    Spec { key: "startup", model: "formal/CarrierStartupRollbackInduction.smt2", hash: "b4df6c743ec40af2c4eb038db8aef5c854adec4f", expected: &["unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "sat", "sat", "sat", "sat", "sat", "sat", "sat", "sat"], first_only: false, mutations: &[Mutation { name: "reserve_without_physical", old: "(debt s) (+ (physical s) 1)))", new: "(debt s) (physical s)))", queries: &[2] },
        Mutation { name: "launch_keeps_reservation", old: "(u s) 0 (+ (l s) 1)", new: "(u s) 1 (+ (l s) 1)", queries: &[2] },
        Mutation { name: "exit_keeps_latch", old: "(- (debt s) 1) (- (physical s) 1)", new: "(debt s) (- (physical s) 1)", queries: &[2] },
        Mutation { name: "rollback_keeps_physical", old: "(- (physical s) (r s))))", new: "(physical s)))", queries: &[2, 7] },
        Mutation { name: "rollback_keeps_latch", old: "(- (debt s) (+ (u s) (r s)))", new: "(debt s)", queries: &[2, 7] },
        Mutation { name: "publish_before_ready", old: "(and (= (stage s) 1) (= (u s) 0) (= (r s) 0) (= t (publish s)))", new: "(and (= (stage s) 1) (= t (publish s)))", queries: &[2] },
        Mutation { name: "admit_after_stop", old: "(and (= (mode s) 0) (gate s)))", new: "(gate s))", queries: &[4] },
        Mutation { name: "admit_before_ready", old: "(and (= (mode s) 0) (gate s)))", new: "(= (mode s) 0))", queries: &[3] },
        Mutation { name: "publish_with_unattempted", old: "(and (= (stage s) 1) (= (u s) 0) (= (r s) 0) (= t (publish s)))", new: "(and (= (stage s) 1) (= (r s) 0) (= t (publish s)))", queries: &[2] },
        Mutation { name: "publish_with_reserved", old: "(and (= (stage s) 1) (= (u s) 0) (= (r s) 0) (= t (publish s)))", new: "(and (= (stage s) 1) (= (u s) 0) (= t (publish s)))", queries: &[2] }] },
    Spec { key: "stop", model: "formal/CarrierStopQuiescenceRank.smt2", hash: "780a90fbeaf71d6d138df4c206ff361797d2989d", expected: &["unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "sat", "sat", "sat", "sat", "sat", "sat", "sat"], first_only: false, mutations: &[Mutation { name: "claim_without_precheck", old: "(and (> (q s) 0) (> (p s) 0) (= t (claim s)))", new: "(and (> (q s) 0) (= t (claim s)))", queries: &[1] },
        Mutation { name: "remove_empty_queue", old: "(and (> (q s) 0) (= t (remove-other s)))", new: "(= t (remove-other s))", queries: &[1] },
        Mutation { name: "settle_without_receipt", old: "(and (> (d s) 0) (= t (settle-own s)))", new: "(= t (settle-own s))", queries: &[1] },
        Mutation { name: "exit_busy_worker", old: "(and (> (w s) (+ (r s) (p s))) (= t (exit s)))", new: "(and (> (w s) 0) (= t (exit s)))", queries: &[1] },
        Mutation { name: "return_with_debt", old: "(and (not (returned s)) (= (q s) 0) (= (d s) 0) (= t (return-own s)))", new: "(and (not (returned s)) (= (q s) 0) (= t (return-own s)))", queries: &[1] },
        Mutation { name: "return_with_queue", old: "(and (not (returned s)) (= (q s) 0) (= (d s) 0) (= t (return-own s)))", new: "(and (not (returned s)) (= (d s) 0) (= t (return-own s)))", queries: &[1] },
        Mutation { name: "underweight_queue_rank", old: "(* 2 (q s))", new: "(q s)", queries: &[3] },
        Mutation { name: "disabled_progress_choice", old: "(ite (> (q s) 0) (remove-own s)", new: "(ite (> (q s) 0) (settle-own s)", queries: &[8] },
        Mutation { name: "double_settle_at_zero", old: "(and (> (d s) 0) (= t (settle-own s)))", new: "(and (>= (d s) 0) (= t (settle-own s)))", queries: &[1] },
        Mutation { name: "exit_with_precheck", old: "(and (> (w s) (+ (r s) (p s))) (= t (exit s)))", new: "(and (> (w s) (r s)) (= t (exit s)))", queries: &[1] },
        Mutation { name: "rank_ignores_return", old: "(p s) (ite (returned s) 0 1)))", new: "(p s)))", queries: &[3] },
        Mutation { name: "physical_ignores_peer", old: "(define-fun physical ((s S)) Bool (= (+ (q s) (r s) (d s) (o s) (w s) (p s)) 0))", new: "(define-fun physical ((s S)) Bool (= (+ (q s) (r s) (d s) (w s) (p s)) 0))", queries: &[4] },
        Mutation { name: "choose_exit_before_abandon", old: "(ite (> (p s) 0) (abandon s)", new: "(ite (> (p s) 0) (exit s)", queries: &[8] }] },
    Spec { key: "epoch", model: "formal/OwnershipHandoffEpochU64V1.smt2", hash: "81391669389a63cf9f802df0b2669c7db774e380", expected: &["unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "sat", "sat", "sat", "sat"], first_only: false, mutations: &[Mutation { name: "live-loan", old: "(not pending) (not live) (bvult epoch max)))", new: "(not pending) (bvult epoch max)))", queries: &[1] },
        Mutation { name: "stale-ticket", old: "(bvult epoch max) (= ticket (bvadd epoch one))))", new: "(bvult epoch max)))", queries: &[4] },
        Mutation { name: "saturation", old: "(not pending) (not live) (bvult epoch max)))", new: "(not pending) (not live)))", queries: &[6] }] },
    Spec { key: "region", model: "formal/OwnershipRegionIdentityV1.smt2", hash: "ce016efe1d3588b167590bd9a9b965d4c59a9851", expected: &["unsat", "unsat", "unsat", "sat", "sat", "sat", "sat", "sat"], first_only: false, mutations: &[Mutation { name: "root-alias", old: "(ite same (and (= a b) (= na nb)) (disjoint a na b nb))", new: "(ite same (and (= a b) (= na nb)) true)", queries: &[2] },
        Mutation { name: "missing-bounds", old: "(and (contained na oa la) (contained nb ob lb))", new: "(contained nb ob lb)", queries: &[1] },
        Mutation { name: "write-alias", old: "(or (and (not wa) (not wb)) (not same) (disjoint oa la ob lb))", new: "true", queries: &[2] }] },
    Spec { key: "worker", model: "formal/WorkerSlotIdentityInductionV1.smt2", hash: "0531ec365c73c19afda5734fa87637e327e2eba2", expected: &["unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "sat", "sat", "sat", "sat", "sat"], first_only: false, mutations: &[Mutation { name: "wrong-slot", old: "(and (= issuer slot) (= presented gen))", new: "(= presented gen)", queries: &[6] },
        Mutation { name: "stale-generation", old: "(and (= issuer slot) (= presented gen))", new: "(= issuer slot)", queries: &[7] },
        Mutation { name: "early-refund", old: "(ite cancel 2 (ite retire 0 phase))", new: "(ite cancel 0 (ite retire 0 phase))", queries: &[3] },
        Mutation { name: "omit-capacity", old: "(< (used phase) cap)", new: "true", queries: &[2] },
        Mutation { name: "omit-exhaustion", old: "(< gen maxgen)", new: "true", queries: &[9] }] },
    Spec { key: "refund", model: "formal/RefundDurableReceipt.smt2", hash: "1e1b4e6ab709061ad08e10b465edcdd35c63da7e", expected: &["unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "sat", "sat", "sat"], first_only: false, mutations: &[Mutation { name: "duplicate-refund", old: "(not receipt)))", new: "true))", queries: &[3] },
        Mutation { name: "split-receipt", old: "(or receipt apply)", new: "receipt", queries: &[2] },
        Mutation { name: "premature-ack", old: "(and (= op 1) auth receipt)", new: "(and (= op 1) auth)", queries: &[5] },
        Mutation { name: "refund-on-fault", old: "(not pre-fault)", new: "true", queries: &[4] }] },
    Spec { key: "receipt_product", model: "formal/MultiPoolReceiptIdentityProduct.smt2", hash: "bcb10c1c55e2162cd76803ebf2e4b8cb8a40fa6f", expected: &["unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "sat", "sat", "sat", "sat", "sat", "sat"], first_only: false, mutations: &[Mutation { name: "ignore_ledger", old: "(and a (= l tl) (= s ts) (= g tg))", new: "(and a (= s ts) (= g tg))", queries: &[1, 2, 9] },
        Mutation { name: "ignore_slot", old: "(and a (= l tl) (= s ts) (= g tg))", new: "(and a (= l tl) (= g tg))", queries: &[1, 3, 9] },
        Mutation { name: "ignore_generation", old: "(and a (= l tl) (= s ts) (= g tg))", new: "(and a (= l tl) (= s ts))", queries: &[4, 10] },
        Mutation { name: "ignore_active", old: "(and a (= l tl) (= s ts) (= g tg))", new: "(and (= l tl) (= s ts) (= g tg))", queries: &[5] },
        Mutation { name: "no_generation_advance", old: "(ite ok (bvadd g one) g)", new: "g", queries: &[7, 10] },
        Mutation { name: "update_on_denial", old: "(ite ok (bvadd g one) g)", new: "(bvadd g one)", queries: &[8, 9] },
        Mutation { name: "reserve_exhausted", old: "(and (not a) (distinct g maxgen))", new: "(not a)", queries: &[11] },
        Mutation { name: "retain_active", old: "(and a (not ok))", new: "a", queries: &[12] }] },
    Spec { key: "cas_rank", model: "formal/CheckedAtomicCasRetryRank.smt2", hash: "f9e89e68e880e733286223dc9cef0bdce5be5107", expected: &["rank_positive", "unsat", "preserves_nonnegative_budgets", "unsat", "all_admitted_steps_decrease_rank", "unsat", "strong_retry_requires_interference", "unsat", "zero_budgets_deny_retry", "unsat", "terminal_does_not_consume_budget", "unsat", "strong_has_no_spurious_budget_after_retry", "unsat", "retry_budget_bound_induction", "unsat", "interference_retry_feasible", "sat", "weak_spurious_retry_feasible", "sat", "mutation_free_retry_breaks_ranking", "sat", "mutation_budget_underflow", "sat", "unbounded_interference_not_ruled_out", "sat"], first_only: false, mutations: &[] },
    Spec { key: "exceptional_ssa", model: "verification/exceptional-ssa/exceptional_ssa.smt2", hash: "dc46c18f7de14e9ca670a749dd01e0b3aca950c9", expected: &["unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "sat", "sat", "sat", "sat"], first_only: false, mutations: &[
        Mutation { name: "ignore-fault", old: "(and running (not fault))", new: "running", queries: &[1] },
        Mutation { name: "ignore-running", old: "(and running (not fault))", new: "(not fault)", queries: &[1] },
        Mutation { name: "always-normal-value", old: "(ite normal v2 fallback)", new: "v2", queries: &[4] },
        Mutation { name: "earlier-ssa-value", old: "(ite normal v2 fallback)", new: "(ite normal v0 fallback)", queries: &[6] }] },
    Spec { key: "integer_norm", model: "formal/NamedIntegerNormalization.smt2", hash: "ae8b4b17414d1592501e8493c68a764a320ef004", expected: &["unsat", "unsat", "unsat", "unsat", "unsat", "sat", "sat", "sat"], first_only: false, mutations: &[
        Mutation { name: "no-adjustment", old: "(ite (< r 0) (ite (> d 0) (+ r d) (- r d)) r)", new: "r", queries: &[1] },
        Mutation { name: "always-add", old: "(ite (< r 0) (ite (> d 0) (+ r d) (- r d)) r)", new: "(ite (< r 0) (+ r d) r)", queries: &[1] },
        Mutation { name: "adjust-positive", old: "(ite (< r 0) (ite (> d 0) (+ r d) (- r d)) r)", new: "(+ r mag)", queries: &[4] }] },
    Spec { key: "integer_norm_bv", model: "formal/NamedIntegerNormalizationBV.smt2", hash: "b0be94e45b7e552e857744b63890ab810fee1ada", expected: &["unsat", "unsat", "unsat", "unsat", "sat", "sat", "sat"], first_only: false, mutations: &[
        Mutation { name: "no-adjustment", old: "(ite (bvslt r zero) (ite (bvsgt d zero) (bvadd r d) (bvsub r d)) r)", new: "r", queries: &[1] },
        Mutation { name: "always-add", old: "(ite (bvslt r zero) (ite (bvsgt d zero) (bvadd r d) (bvsub r d)) r)", new: "(ite (bvslt r zero) (bvadd r d) r)", queries: &[1] },
        Mutation { name: "adjust-positive", old: "(ite (bvslt r zero) (ite (bvsgt d zero) (bvadd r d) (bvsub r d)) r)", new: "(bvadd r ((_ extract 63 0) mag))", queries: &[3] }] },
    Spec { key: "q15_partition", model: "formal/q15-partition/partition-address.smt2", hash: "51b7d2125c61c1b476593eb2417a8295201ae709", expected: &["sat", "unsat", "unsat", "unsat", "unsat", "unsat", "unsat", "sat", "sat", "sat", "sat", "sat"], first_only: false, mutations: &[
        Mutation { name: "drop-disjointness", old: "(or (<= (+ a bytes) b) (<= (+ b bytes) a))", new: "true", queries: &[4] },
        Mutation { name: "partial-vector-load", old: "(<= (+ (* 8 v) 8) n)", new: "(< (* 8 v) n)", queries: &[3] },
        Mutation { name: "inclusive-left-partition", old: "(and (<= 0 i) (< i k)) (and (<= k i) (< i n))", new: "(and (<= 0 i) (<= i k)) (and (<= k i) (< i n))", queries: &[5] },
        Mutation { name: "drop-end-capacity", old: "(<= (+ a bytes) bound)", new: "(< a bound)", queries: &[2] }] },
    Spec { key: "q15_finish", model: "formal/q15-machine-finish/finish.smt2", hash: "39567e3fc1f4ef88e1a2720d7700c4236c424d45", expected: &["sat", "unsat", "unsat", "unsat", "unsat", "unsat", "sat", "sat", "sat", "sat"], first_only: false, mutations: &[
        Mutation { name: "no-bias", old: "(ite (bvslt s zero) (bvadd s bias) s)", new: "s", queries: &[2] },
        Mutation { name: "bias-plus-one", old: "(bvadd s bias)", new: "(bvadd s divisor)", queries: &[2] },
        Mutation { name: "logical-shift", old: "(bvashr adjusted (_ bv15 64))", new: "(bvlshr adjusted (_ bv15 64))", queries: &[2] },
        Mutation { name: "no-clamp", old: "(clamp shifted)", new: "shifted", queries: &[4] }] },
    Spec { key: "q15_neon", model: "formal/q15-neon/pair.smt2", hash: "3ab9a93231bd6b4512e663b83f3f5300ba9d46d9", expected: &["sat", "unsat", "unsat", "unsat", "unsat", "unsat", "sat", "sat"], first_only: false, mutations: &[
        Mutation { name: "narrow-first", old: "(bvadd ((_ sign_extend 32) p) ((_ sign_extend 32) q))", new: "((_ sign_extend 32) (bvadd p q))", queries: &[2] },
        Mutation { name: "unsigned-first", old: "(bvadd ((_ sign_extend 32) p) ((_ sign_extend 32) q))", new: "(bvadd ((_ zero_extend 32) p) ((_ sign_extend 32) q))", queries: &[2] }] },
];
fn rows<'a>(out: &'a [u8], err: &[u8], ok: bool) -> Result<Vec<&'a str>, &'static str> {
    if !ok || !err.is_empty() { return Err("solver exit or diagnostics"); }
    Ok(std::str::from_utf8(out).map_err(|_| "invalid UTF-8")?.lines().collect())
}
fn validate<'a>(out: &'a [u8], err: &[u8], ok: bool, expected: &[&str], baseline: bool) -> Result<Vec<&'a str>, &'static str> {
    let v = rows(out, err, ok)?;
    if v.len() != expected.len() { return Err("transcript length"); }
    for (actual, want) in v.iter().zip(expected) {
        if baseline || !matches!(*want, "sat" | "unsat") {
            if actual != want { return Err("transcript mismatch"); }
        } else if !matches!(*actual, "sat" | "unsat") { return Err("unknown solver status"); }
    }
    Ok(v)
}
fn change(source: &str, old: &str, new: &str, first_only: bool) -> Result<String, &'static str> {
    if old.is_empty() || old == new { return Err("no-op mutation"); }
    let n = source.matches(old).count();
    if n == 0 || (!first_only && n != 1) { return Err("mutation site count"); }
    Ok(source.replacen(old, new, 1))
}
fn solve(source: &str, spec: &Spec, baseline: bool) -> Vec<String> {
    let mut child = Command::new("timeout").args(["--kill-after=5s", "60s", "z3", "-in", "-smt2"])
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().expect("start Z3");
    let written = child.stdin.take().expect("stdin").write_all(source.as_bytes());
    let out = child.wait_with_output().expect("collect Z3");
    written.expect("write model");
    validate(&out.stdout, &out.stderr, out.status.success(), spec.expected, baseline)
        .expect("reject invalid solver transcript").into_iter().map(str::to_owned).collect()
}
fn replay(s: &Spec) {
    let hash = Command::new("git").args(["hash-object", s.model]).output().expect("git hash-object");
    assert!(hash.status.success() && hash.stderr.is_empty());
    assert_eq!(std::str::from_utf8(&hash.stdout).expect("hash UTF-8").trim_end(), s.hash);
    let source = fs::read_to_string(s.model).expect("read exact model");
    let base = solve(&source, s, true);
    for m in s.mutations {
        let changed = change(&source, m.old, m.new, s.first_only).expect("mutation target");
        let result = solve(&changed, s, false);
        assert!(!m.queries.is_empty());
        for &query in m.queries {
            assert!((1..=base.len()).contains(&query));
            assert_eq!(base[query-1], "unsat", "baseline {}", m.name);
            assert_eq!(result[query-1], "sat", "undetected {}", m.name);
        }
        println!("MUTANT_DETECTED {} {} {:?}", s.key, m.name, m.queries);
    }
    let u = s.expected.iter().filter(|&&x| x=="unsat").count();
    let sat = s.expected.iter().filter(|&&x| x=="sat").count();
    println!("PROOF_REPLAY_PASS {} UNSAT={} SAT={} MUTANTS={} ABSTRACT_ONLY",s.key,u,sat,s.mutations.len());
}
fn main() {
    let key = std::env::args().nth(1).expect("model key");
    assert_eq!(std::env::args().count(), 2, "one model key");
    replay(SPECS.iter().find(|s| s.key == key).expect("unknown model key"));
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn baseline() { assert!(validate(b"label\nunsat\nsat\n",b"",true,&["label","unsat","sat"],true).is_ok()); }
    #[test] fn mutant() { assert!(validate(b"label\nsat\nunsat\n",b"",true,&["label","unsat","sat"],false).is_ok()); }
    #[test] fn invalid_transcripts() {
        let expected = ["label","unsat","sat"];
        for bad in [b"wrong\nunsat\nsat\n".as_slice(), b"label\nunknown\nsat\n",b"label\nunsat\n",b"label\nunsat\nsat\nsat\n", &[255]] {
            assert!(validate(bad,b"",true,&expected,false).is_err());
        }
        assert!(validate(b"label\nsat\nsat\n",b"",true,&expected,true).is_err());
        assert!(validate(b"label\nunsat\nsat\n",b"warning",true,&expected,true).is_err());
        assert!(validate(b"label\nunsat\nsat\n",b"",false,&expected,true).is_err());
    }
    #[test] fn sites() {
        assert_eq!(change("a a","a","b",true),Ok("b a".to_owned()));
        assert!(change("a a","a","b",false).is_err());
        assert!(change("a","z","b",false).is_err());
        assert!(change("a","a","a",false).is_err());
        assert!(change("a","","b",false).is_err());
    }
    #[test] fn census() {
        assert_eq!(SPECS.len(),22);
        assert_eq!(SPECS.iter().map(|s|s.mutations.len()).sum::<usize>(),103);
        for s in SPECS { for m in s.mutations { for &n in m.queries { assert_eq!(s.expected[n-1],"unsat"); } } }
    }
}
