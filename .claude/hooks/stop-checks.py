#!/usr/bin/env python3
"""Stop hook: a fleet worker cannot finish while the project checks fail.

Runs .claude/hooks/checks.sh (typecheck, lint, tests, security scans) when FLEET_ROLE=worker.
Failing checks: exit 2, so the agent continues and fixes them. After MAX_BLOCKS blocks in one session it may
stop, so a broken environment cannot loop forever; its report must then say the checks fail.
Other sessions (people, the orchestrator, reviewers) are not affected.
"""
import json
import os
import subprocess
import sys
import tempfile

MAX_BLOCKS = 3


def run_checks(project):
    script = os.path.join(project, ".claude", "hooks", "checks.sh")
    if not os.path.exists(script):
        return 0, ""
    r = subprocess.run(["sh", script], cwd=project, capture_output=True, text=True, timeout=900)
    return r.returncode, (r.stdout + r.stderr)


def blocks_so_far(session):
    path = os.path.join(tempfile.gettempdir(), f"fleet-stop-{session}")
    try:
        with open(path) as f:
            n = int(f.read() or 0)
    except (OSError, ValueError):
        n = 0
    with open(path, "w") as f:
        f.write(str(n + 1))
    return n


if __name__ == "__main__":
    event = json.load(sys.stdin)
    if os.environ.get("FLEET_ROLE") != "worker":
        sys.exit(0)
    project = os.environ.get("CLAUDE_PROJECT_DIR") or event.get("cwd") or os.getcwd()
    try:
        code, out = run_checks(project)
    except subprocess.TimeoutExpired:
        code, out = 1, "checks.sh ran longer than 15 minutes."
    if code == 0:
        sys.exit(0)
    if blocks_so_far(event.get("session_id", "unknown")) >= MAX_BLOCKS:
        sys.exit(0)
    tail = "\n".join(out.strip().splitlines()[-40:])
    print("Checks fail (.claude/hooks/checks.sh). You cannot finish yet. Fix the cause, do not weaken or skip "
          f"tests, then run the checks again.\n\n{tail}", file=sys.stderr)
    sys.exit(2)
