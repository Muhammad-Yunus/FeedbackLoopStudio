#!/usr/bin/env bash
set -euo pipefail

# Feedback Loop Studio — Full Installation, Preflight & Readiness Script
# Ensures all critical dependencies, environment setup, type-checks,
# production bundle, and live server health checks succeed cleanly.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

LOG_FILE="${ROOT_DIR}/install.log"
USE_CI=0
FORCE_NPM=0
SKIP_BUILD=0
SKIP_PROBE=0

for arg in "$@"; do
  case "$arg" in
    --ci) USE_CI=1 ;;
    --npm) FORCE_NPM=1 ;;
    --skip-build) SKIP_BUILD=1 ;;
    --skip-probe) SKIP_PROBE=1 ;;
    --help|-h)
      cat <<'EOF'
Usage: ./install.sh [options]

Options:
  --ci          Use clean lockfile installation (npm ci / bun install --frozen-lockfile)
  --npm         Force npm even when bun and bun.lock are present
  --skip-build  Install and verify dependencies without running TypeScript/Vite build
  --skip-probe  Skip live production HTTP server readiness probe
  -h, --help    Show this help message
EOF
      exit 0
      ;;
    *)
      echo "Unknown option: $arg (use --help for usage)" >&2
      exit 1
      ;;
  esac
done

: > "$LOG_FILE"
exec > >(tee -a "$LOG_FILE") 2>&1

ts() {
  date '+%Y-%m-%d %H:%M:%S'
}

log_step()  { printf '[%s] [STEP ] %s\n' "$(ts)" "$*"; }
log_info()  { printf '[%s] [INFO ] %s\n' "$(ts)" "$*"; }
log_ok()    { printf '[%s] [OK   ] %s\n' "$(ts)" "$*"; }
log_warn()  { printf '[%s] [WARN ] %s\n' "$(ts)" "$*"; }
log_error() { printf '[%s] [ERROR] %s\n' "$(ts)" "$*" >&2; }

on_error() {
  local exit_code=$?
  local line_no=$1
  log_error "Installation aborted at line ${line_no} (exit code ${exit_code}). See ${LOG_FILE} for details."
  exit "$exit_code"
}
trap 'on_error $LINENO' ERR

echo "======================================================================"
echo "  Feedback Loop Studio — Automated Installer & Readiness Verifier"
echo "======================================================================"
log_info "Workspace root : ${ROOT_DIR}"
log_info "Log file       : ${LOG_FILE}"

# ----------------------------------------------------------------------
# Step 1: System & Runtime Preflight
# ----------------------------------------------------------------------
log_step "1/6 Checking Node.js, package manager & system prerequisites..."

if ! command -v node >/dev/null 2>&1; then
  log_error "Node.js is not installed. Please install Node.js >= 22.18.0 (https://nodejs.org/)."
  exit 1
fi

NODE_RAW="$(node -v)"
NODE_CLEAN="${NODE_RAW#v}"
NODE_MAJ="${NODE_CLEAN%%.*}"
NODE_REST="${NODE_CLEAN#*.}"
NODE_MIN="${NODE_REST%%.*}"

log_info "Detected Node.js ${NODE_RAW} ($(command -v node))"
if (( NODE_MAJ < 20 )); then
  log_error "Node.js ${NODE_RAW} is unsupported. Upgrade to Node.js >= 22.18.0."
  exit 1
elif (( NODE_MAJ < 22 || (NODE_MAJ == 22 && NODE_MIN < 18) )); then
  log_warn "Node.js ${NODE_RAW} detected: dev mode (tsx) works, but production 'npm start' (node server.ts) requires >= 22.18.0."
else
  log_ok "Node.js version check passed (>= 22.18.0 native TypeScript runtime)."
fi

PKG_MGR=""
if [[ "$FORCE_NPM" -eq 0 && -f "${ROOT_DIR}/bun.lock" ]] && command -v bun >/dev/null 2>&1; then
  PKG_MGR="bun"
  log_info "Detected bun v$(bun -v) matching bun.lock"
elif command -v npm >/dev/null 2>&1; then
  PKG_MGR="npm"
  log_info "Detected npm v$(npm -v)"
elif command -v bun >/dev/null 2>&1; then
  PKG_MGR="bun"
  log_info "Detected bun v$(bun -v)"
else
  log_error "Neither npm nor bun was found in PATH."
  exit 1
fi

if [[ ! -w "$ROOT_DIR" ]]; then
  log_error "Workspace directory ${ROOT_DIR} is not writable."
  exit 1
fi
log_ok "System prerequisites verified."

# ----------------------------------------------------------------------
# Step 2: Critical Project Manifest & Source Verification
# ----------------------------------------------------------------------
log_step "2/6 Checking critical project files..."
REQUIRED_BASE=(
  "package.json"
  "index.html"
  "server.ts"
  "tsconfig.json"
  "vite.config.ts"
  "metadata.json"
  "scripts/verify-setup.mjs"
  "src/main.tsx"
  "src/App.tsx"
  "src/index.css"
)
for f in "${REQUIRED_BASE[@]}"; do
  if [[ ! -f "${ROOT_DIR}/${f}" ]]; then
    log_error "Critical file missing: ${f}"
    exit 1
  fi
done
log_ok "All ${#REQUIRED_BASE[@]} critical manifest & source files present."

# ----------------------------------------------------------------------
# Step 3: Environment File Bootstrap (.env)
# ----------------------------------------------------------------------
log_step "3/6 Checking environment configuration..."
if [[ -f "${ROOT_DIR}/.env" ]]; then
  log_ok ".env configuration file already exists (preserved without overwriting)."
elif [[ -n "${GEMINI_API_KEY:-}" && "${GEMINI_API_KEY:-}" != "MY_GEMINI_API_KEY" ]]; then
  log_ok "Runtime GEMINI_API_KEY environment variable detected (skipping placeholder .env creation)."
elif [[ -f "${ROOT_DIR}/.env.example" ]]; then
  cp "${ROOT_DIR}/.env.example" "${ROOT_DIR}/.env"
  log_warn "Created .env from .env.example. Set GEMINI_API_KEY inside .env if you want to enable the AI Control Assistant."
else
  log_warn ".env and .env.example not found; using process environment defaults (PORT=3000)."
fi

# ----------------------------------------------------------------------
# Step 4: Install Dependencies & Verify Resolution
# ----------------------------------------------------------------------
log_step "4/6 Installing dependencies via ${PKG_MGR}..."
if [[ "$PKG_MGR" == "npm" ]]; then
  if [[ "$USE_CI" -eq 1 && -f "${ROOT_DIR}/package-lock.json" ]]; then
    log_info "Running: npm ci --no-audit --no-fund"
    npm ci --no-audit --no-fund
  else
    log_info "Running: npm install --no-audit --no-fund"
    npm install --no-audit --no-fund
  fi
else
  if [[ "$USE_CI" -eq 1 ]]; then
    log_info "Running: bun install --frozen-lockfile"
    bun install --frozen-lockfile
  else
    log_info "Running: bun install"
    bun install
  fi
fi

log_info "Validating installed packages in node_modules/..."
node "${ROOT_DIR}/scripts/verify-setup.mjs" --stage=postinstall
log_ok "Dependency installation and resolution verified."

# ----------------------------------------------------------------------
# Step 5: Static Type-Check & Production Bundle Build
# ----------------------------------------------------------------------
if [[ "$SKIP_BUILD" -eq 0 ]]; then
  log_step "5/6 Running TypeScript type-check (npm run lint) & production build (npm run build)..."
  npm run lint
  log_ok "TypeScript static check passed with 0 errors."

  npm run build
  log_ok "Vite production bundle built cleanly into dist/."
else
  log_warn "5/6 Skipped TypeScript & Vite build (--skip-build)."
fi

# ----------------------------------------------------------------------
# Step 6: End-to-End Runtime & HTTP Readiness Verification
# ----------------------------------------------------------------------
if [[ "$SKIP_BUILD" -eq 0 && "$SKIP_PROBE" -eq 0 ]]; then
  log_step "6/6 Running live server boot & HTTP readiness probe..."
  node "${ROOT_DIR}/scripts/verify-setup.mjs" --stage=full
  log_ok "Live server booted and verified HTTP 200 on /api/health, /, and static assets."
elif [[ "$SKIP_BUILD" -eq 0 ]]; then
  log_step "6/6 Verifying built artifacts (--skip-probe)..."
  node "${ROOT_DIR}/scripts/verify-setup.mjs" --stage=build
else
  log_info "6/6 Skipped build/runtime probe (--skip-build)."
fi

echo ""
echo "======================================================================"
log_ok "Feedback Loop Studio is FULLY INSTALLED, VERIFIED, and READY!"
echo "  Development server : npm run dev          (http://localhost:3000)"
echo "  Production server  : NODE_ENV=production npm start"
echo "  Health check URL   : http://localhost:3000/api/health"
echo "  Install log saved  : ${LOG_FILE}"
echo "======================================================================"
