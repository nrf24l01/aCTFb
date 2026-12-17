#!/bin/sh
# Regression test (selector: tests/vuln1_regression.sh): after the fix the
# service must still greet a legitimate user and must NOT execute injected
# code.
SRC="$1"
OUT=$("$SRC/service/greeter" 'world' 2>/dev/null | head -1)
[ "$OUT" = "Hello, world" ] || exit 1
rm -f /tmp/still-pwned
"$SRC/service/greeter" 'x; touch /tmp/still-pwned' >/dev/null 2>&1
[ ! -f /tmp/still-pwned ]
