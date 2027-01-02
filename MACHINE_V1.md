# Compiling scalar state machines for Node

The build-time export @atto-lang/source-js/machine-v1.node requires the
checked projection compiler from atto-lang/atto-common-source at
3dd879946a23a1cedd82339c581e75199ff0ca27. Build it from the reviewed
checkout. Always set the executable path in the build configuration.
The generated ES module runs without a frontend or guest interpreter.

```js
import {compileMachineV1} from '@atto-lang/source-js/machine-v1.node';
const moduleSource = compileMachineV1(guestSource, absoluteFrontendPath);
```

Run from the JS checkout, setting COMMON to the absolute path of the
common-source checkout. Use Node 22 or later on Linux.

```sh
dir="$COMMON/shared/state_machine_v1"
g++ -std=c++20 -Wall -Wextra -Werror "$dir/portable.cpp" -o "$dir/emit"
node --test tests/machine-v1.test.mjs
python3 -O tests/machine-v1-suite.py "$dir" "$dir/emit"
# Optional separate-process compiler driver
python3 -O "$dir/target_test.py" js node tests/emit-machine-v1.mjs "$dir/emit"
```

The optional entry point handles the bounded ASCII scalar profile only.
Call entry with signed 64-bit BigInt arguments. This interface has no actor
authority, runtime transitions, guest allocation or dynamic compilation
fallback. The ordinary JS frontend is unchanged.
