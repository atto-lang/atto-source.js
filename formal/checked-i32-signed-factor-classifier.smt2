; MODEL_ONLY: signed i32 factor classifier with widened magnitude.
(set-logic QF_BV)
(declare-const f (_ BitVec 32))
(define-fun w () (_ BitVec 64) ((_ sign_extend 32) f))
(define-fun mag () (_ BitVec 64) (ite (bvslt w (_ bv0 64)) (bvneg w) w))
(define-fun candidate () Bool (and (distinct mag (_ bv0 64)) (distinct w (_ bv1 64)) (= (bvand mag (bvsub mag (_ bv1 64))) (_ bv0 64))))
(define-fun enumerated () Bool (or (= f (_ bv2 32)) (= f (_ bv4 32)) (= f (_ bv8 32)) (= f (_ bv16 32)) (= f (_ bv32 32)) (= f (_ bv64 32)) (= f (_ bv128 32)) (= f (_ bv256 32)) (= f (_ bv512 32)) (= f (_ bv1024 32)) (= f (_ bv2048 32)) (= f (_ bv4096 32)) (= f (_ bv8192 32)) (= f (_ bv16384 32)) (= f (_ bv32768 32)) (= f (_ bv65536 32)) (= f (_ bv131072 32)) (= f (_ bv262144 32)) (= f (_ bv524288 32)) (= f (_ bv1048576 32)) (= f (_ bv2097152 32)) (= f (_ bv4194304 32)) (= f (_ bv8388608 32)) (= f (_ bv16777216 32)) (= f (_ bv33554432 32)) (= f (_ bv67108864 32)) (= f (_ bv134217728 32)) (= f (_ bv268435456 32)) (= f (_ bv536870912 32)) (= f (_ bv1073741824 32)) (= f (_ bv4294967295 32)) (= f (_ bv4294967294 32)) (= f (_ bv4294967292 32)) (= f (_ bv4294967288 32)) (= f (_ bv4294967280 32)) (= f (_ bv4294967264 32)) (= f (_ bv4294967232 32)) (= f (_ bv4294967168 32)) (= f (_ bv4294967040 32)) (= f (_ bv4294966784 32)) (= f (_ bv4294966272 32)) (= f (_ bv4294965248 32)) (= f (_ bv4294963200 32)) (= f (_ bv4294959104 32)) (= f (_ bv4294950912 32)) (= f (_ bv4294934528 32)) (= f (_ bv4294901760 32)) (= f (_ bv4294836224 32)) (= f (_ bv4294705152 32)) (= f (_ bv4294443008 32)) (= f (_ bv4293918720 32)) (= f (_ bv4292870144 32)) (= f (_ bv4290772992 32)) (= f (_ bv4286578688 32)) (= f (_ bv4278190080 32)) (= f (_ bv4261412864 32)) (= f (_ bv4227858432 32)) (= f (_ bv4160749568 32)) (= f (_ bv4026531840 32)) (= f (_ bv3758096384 32)) (= f (_ bv3221225472 32)) (= f (_ bv2147483648 32))))
(push)(assert candidate)(assert (not enumerated))(check-sat)(pop)
(push)(assert enumerated)(assert (not candidate))(check-sat)(pop)
; Signed extrema and negative identity are admitted; zero and positive identity are not.
(push)(assert (= f #x80000000))(assert candidate)(check-sat)(pop)
(push)(assert (= f #xffffffff))(assert candidate)(check-sat)(pop)
(push)(assert (= f #x00000000))(assert candidate)(check-sat)(pop)
(push)(assert (= f #x00000001))(assert candidate)(check-sat)(pop)
; A positive-only classifier loses the minimum signed factor.
(push)(assert (= f #x80000000))(assert candidate)(assert (not (bvsge f (_ bv2 32))))(check-sat)(pop)
