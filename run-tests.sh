#!/usr/bin/env bash
# =============================================================================
# Test Runner for minis
#
# Runs the Node.js native test suite. Some tests (e.g. xlsx-utils) import
# root-relative modules (/utils/table-utils.js) that only resolve in the
# browser; those need the --experimental-loader flag with tests/loader.mjs.
#
# Usage:
#   ./run-tests.sh            # Run all tests
#   ./run-tests.sh data-parser # Run only the data-parser tests
#   ./run-tests.sh xlsx-utils  # Run only the xlsx-utils tests
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEST_DIR="${SCRIPT_DIR}/tests"

# Check Node.js availability
if ! command -v node &>/dev/null; then
  echo "ERROR: node is not installed or not in PATH." >&2
  exit 1
fi

# Check Node.js version (20+ recommended for --experimental-loader support)
NODE_MAJOR=$(node -v | sed 's/v\([0-9]*\).*/\1/')
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "WARNING: Node.js v${NODE_MAJOR} detected. v20+ recommended for --experimental-loader." >&2
fi

# Build the node --test arguments from positional args (if any)
TEST_ARGS=()
if [ "$#" -gt 0 ]; then
  for pattern in "$@"; do
    found=0
    for f in "${TEST_DIR}"/*.test.js; do
      if [[ "$(basename "$f")" == *"${pattern}"* ]]; then
        TEST_ARGS+=("$f")
        found=1
      fi
    done
    if [ "$found" -eq 0 ]; then
      echo "WARNING: No test file matching '${pattern}' found in ${TEST_DIR}" >&2
    fi
  done
fi

echo "=== Running Node.js tests ==="
echo "Node version: $(node -v)"
echo ""

# When no specific test files were requested, run everything:
#   1. xlsx-utils.test.js needs --experimental-loader (root-relative imports)
#   2. All other tests run with plain `node --test`
if [ "${#TEST_ARGS[@]}" -eq 0 ]; then
  if [ -f "${TEST_DIR}/xlsx-utils.test.js" ]; then
    echo "--- xlsx-utils tests (with experimental-loader) ---"
    node --experimental-loader "${TEST_DIR}/loader.mjs" --test "${TEST_DIR}/xlsx-utils.test.js"
    echo ""
  fi

  # Collect all test files EXCEPT xlsx-utils.test.js (already run above)
  TEST_ARGS=()
  for f in "${TEST_DIR}"/*.test.js; do
    if [[ "$(basename "$f")" != "xlsx-utils.test.js" ]]; then
      TEST_ARGS+=("$f")
    fi
  done
fi

# Run the remaining tests
if [ "${#TEST_ARGS[@]}" -gt 0 ]; then
  node --test "${TEST_ARGS[@]}"
fi

echo ""
echo "=== Done ==="
