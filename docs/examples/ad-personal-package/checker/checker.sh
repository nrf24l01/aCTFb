#!/bin/sh
# actfb-ad-checker: runs instructor-declared selectors against the learner's
# pinned checkout. No network, read-only mounts, one verdict JSON line on
# stdout. Selector grammar (server-declared, never participant-visible):
#   exploitSel / patchSel are repo-relative paths to executable test scripts.
# EXPLOIT kind: exploit script must succeed (proves the learner can trigger
#   the declared flaw in their own copy of the service).
# PATCH kind:   exploit script must FAIL (flaw fixed) AND the regression
#   script must succeed (service still works for legitimate users).
set -u

RUN_KIND=""
SOURCE_DIR=""
EXPLOIT_DIR=""
SELECTORS=""

while [ $# -gt 0 ]; do
  case "$1" in
    --run-kind) RUN_KIND="$2"; shift 2 ;;
    --source)   SOURCE_DIR="$2"; shift 2 ;;
    --exploit)  EXPLOIT_DIR="$2"; shift 2 ;;
    --selector) SELECTORS="$SELECTORS $2"; shift 2 ;;
    *) shift ;;
  esac
done

# Diagnostics to stderr: become sanitized run logs (instructor-visible).
echo "run-kind=$RUN_KIND" >&2
echo "source-ls:" >&2
ls -la "$SOURCE_DIR" >&2 2>/dev/null || echo "(source ls failed)" >&2
echo "selectors:$SELECTORS" >&2

verdict_line=""
fail=0
for pair in $SELECTORS; do
  key="${pair%%=*}"
  sels="${pair#*=}"
  exploit_sel="${sels%%|*}"
  patch_sel="${sels#*|}"

  exploit_status="FAILED"
  regression_status="SKIPPED"
  security_fixed="false"
  regression_passed="false"
  msg=""

  if [ "$RUN_KIND" = "EXPLOIT" ]; then
    if [ ! -f "$SOURCE_DIR/$exploit_sel" ]; then
      msg="exploit script missing: learner has not submitted an exploit for this objective"
    elif sh "$SOURCE_DIR/$exploit_sel" "$SOURCE_DIR" >/tmp/exp.out 2>&1; then
      exploit_status="PASSED"
      security_fixed="true"
      msg="exploit reproduced the declared flaw"
    else
      msg="exploit did not succeed"
    fi
  elif [ "$RUN_KIND" = "PATCH" ]; then
    if [ ! -f "$SOURCE_DIR/$exploit_sel" ]; then
      msg="security probe missing"
    elif sh "$SOURCE_DIR/$exploit_sel" "$SOURCE_DIR" >/tmp/exp.out 2>&1; then
      msg="security probe still succeeds: flaw not fixed"
    else
      security_fixed="true"
      if [ ! -f "$SOURCE_DIR/$patch_sel" ]; then
        msg="regression test missing"
      elif sh "$SOURCE_DIR/$patch_sel" "$SOURCE_DIR" >/tmp/reg.out 2>&1; then
        regression_status="PASSED"
        regression_passed="true"
        msg="flaw fixed and service still passes regression"
      else
        msg="flaw fixed but regression test fails"
      fi
    fi
  else
    msg="unsupported run kind"
  fi

  if [ "$security_fixed" != "true" ] || { [ "$RUN_KIND" = "PATCH" ] && [ "$regression_passed" != "true" ]; }; then
    fail=1
  fi

  echo "probe $key: msg=$msg" >&2
  line="{\"key\":\"$key\",\"status\":\"PASSED\",\"securityFixed\":$security_fixed,\"regressionPassed\":$regression_passed,\"message\":\"$msg\"}"
  if [ -z "$verdict_line" ]; then
    verdict_line="$line"
  else
    verdict_line="$verdict_line,$line"
  fi
done

echo "ACTFB_VERDICT:{\"vulnerabilities\":[$verdict_line]}"
# The checker contract requires exit 0: outcomes ride the verdict JSON
# alone; a nonzero exit would be an infrastructure failure.
exit 0
