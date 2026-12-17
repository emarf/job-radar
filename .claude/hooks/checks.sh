#!/bin/sh
# Project checks. The Stop hook runs this for fleet workers; CI and people can run it too.
# factory init fills in the project's own commands. Keep the order cheap to expensive.
set -e
# Worktrees have no .env: tests use the local docker test DB from .env.example (not a secret).
export TEST_DATABASE_URL="${TEST_DATABASE_URL:-postgresql://radar:radar@localhost:5433/job_radar_test}"
pnpm run typecheck
pnpm run format:check
# Secrets in any commit (lane commits too, before they are pushed). False positive: allowlist it in .gitleaks.toml.
gitleaks git --no-banner --redact .
# Known vulnerable dependencies; moderate and low do not fail the checks.
pnpm audit --audit-level high
pnpm run test
