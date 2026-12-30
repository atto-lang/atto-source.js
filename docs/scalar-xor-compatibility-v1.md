# Checked worker scalar operators

The existing Worker parser now implements statement caret return, typed integer XOR, checked shift counts 0..63, bitwise AND/OR, arithmetic right shift, and XOR assignment. This reconciliation preserves the current implementation and adds actual guest regression cases; no numeric interpretation of channel `<<` / `>>`, general power or Boolean coercion is introduced. Run `node --test tests/scalar-xor-contract.test.mjs`. No host-GC or native AOT guarantee.
