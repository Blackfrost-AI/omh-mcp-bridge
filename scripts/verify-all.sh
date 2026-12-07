#!/usr/bin/env bash
# verify-all.sh — full verification matrix for the omh-mcp-bridge completion build.
# Run from the repo root:  bash scripts/verify-all.sh [--quick]
#   --quick  skips the slow mobile simulator/gradle builds (already proven separately).
set -uo pipefail
cd "$(dirname "$0")/.."

QUICK=0
[ "${1:-}" = "--quick" ] && QUICK=1

PASS=0; FAIL=0; FAILED_ITEMS=()

# run <name> <cmd...> — captures the REAL exit code of cmd (no pipe masking).
run() {
  local name="$1"; shift
  echo ""
  echo "=== $name ==="
  local out rc
  out=$("$@" 2>&1); rc=$?
  echo "$out" | tail -6
  if [ $rc -eq 0 ]; then
    PASS=$((PASS+1)); echo "PASS: $name"
  else
    FAIL=$((FAIL+1)); FAILED_ITEMS+=("$name"); echo "FAIL: $name (exit $rc)"
  fi
}

echo "========================================"
echo " omh-mcp-bridge completion verification"
echo " $(date -u +%Y-%m-%dT%H:%M:%SZ)  quick=$QUICK"
echo "========================================"

# 1. Syntax check (all src files)
run "npm run check (syntax)" npm run check

# 2. JS test suite (needs a real python interpreter for the evidence tools)
export TEST_PYTHON="$(command -v python3)"
run "npm test (JS suite)" env TEST_PYTHON="$TEST_PYTHON" npm test

# 3. Lockfile integrity: committed AND matches a fresh --package-lock-only regen
run "package-lock.json committed" git ls-files --error-unmatch package-lock.json
run "package-lock.json current" bash -c 'before=$(git show HEAD:package-lock.json | shasum -a 256 | cut -d" " -f1); npm install --package-lock-only --ignore-scripts --no-audit --no-fund >/dev/null 2>&1; after=$(shasum -a 256 package-lock.json | cut -d" " -f1); git checkout -- package-lock.json; if [ "$before" = "$after" ]; then echo "lock matches package.json (current)"; else echo "DRIFT: committed lock is stale vs package.json"; exit 1; fi'

# 4. Swift library build
run "swift build (iOS lib)" swift build --package-path mobile/ios

# 5. Swift tests
run "swift test (iOS)" swift test --package-path mobile/ios

if [ "$QUICK" -eq 0 ]; then
  # 6. xcodebuild iOS Simulator build (slow).
  # NOTE: no internal `| tail` — that would mask the real exit code (pipefail off
  # in the subshell). run() captures full output and trims display itself.
  run "xcodebuild iOS Simulator" bash -c 'cd mobile/ios && xcodebuild -scheme OMHMCP -destination "generic/platform=iOS Simulator" CODE_SIGNING_ALLOWED=NO build'

  # 7. Android gradle tests (slow). Same: no internal pipe, real exit code.
  run "gradle test (Android)" bash -c 'cd mobile/android && ./gradlew test'
fi

# 8. Anti-pattern sweeps (must be ABSENT)
echo ""
echo "=== Anti-pattern sweeps ==="
check_absent() {
  local label="$1" pattern="$2" file="$3"
  if grep -q "$pattern" "$file" 2>/dev/null; then
    echo "FAIL: $label still present in $file"; FAIL=$((FAIL+1)); FAILED_ITEMS+=("$label")
  else
    echo "PASS: $label removed"; PASS=$((PASS+1))
  fi
}
check_absent "integer-only gate" "Number.isSafeInteger" "src/authorized-evidence.mjs"
check_absent "hardcoded protocol versions" "2024-11-05" "evidence/server.mjs"
check_absent "hand-rolled readline" "createInterface" "evidence/server.mjs"

# 9. Positive feature checks (must be PRESENT)
check_present() {
  local label="$1" pattern="$2" file="$3"
  if grep -q "$pattern" "$file" 2>/dev/null; then
    echo "PASS: $label present"; PASS=$((PASS+1))
  else
    echo "FAIL: $label missing"; FAIL=$((FAIL+1)); FAILED_ITEMS+=("$label")
  fi
}
check_present "cancellation/abort" "signal" "src/authorized-evidence.mjs"
check_present "zod strictObject" "strictObject" "evidence/server.mjs"
check_present "createPinnedFetch export" "export function createPinnedFetch" "src/https-transport.mjs"
check_present "stale-lock liveness" "ESRCH" "src/audit-journal.mjs"
check_present "args digest" "args_digest" "src/audit-journal.mjs"

# 10. License + vectors + cross-platform files
run "LICENSE exists" test -f LICENSE
run "test-vectors valid JSON" node -e "JSON.parse(require('fs').readFileSync('test-vectors/tokens.json','utf8')); console.log('valid')"
run "iOS test target exists" test -d mobile/ios/Tests/OMHMCPTests
run "Android tests exist" test -d mobile/android/src/test/kotlin/omhmcp

echo ""
echo "========================================"
echo " RESULTS: $PASS passed, $FAIL failed"
echo "========================================"
if [ ${#FAILED_ITEMS[@]} -gt 0 ]; then
  echo "Failed items:"
  for item in "${FAILED_ITEMS[@]}"; do echo "  - $item"; done
  exit 1
fi
echo "ALL GREEN"
