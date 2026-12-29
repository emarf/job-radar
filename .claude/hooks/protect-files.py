#!/usr/bin/env python3
"""PreToolUse hook for file tools.

Blocks reading or writing secret files, and writing the guardrail config itself.
Exit 2 = blocked; the message on stderr goes to the agent.
"""
import json
import os
import re
import sys

# Secret files: never read or write. .env.example / .sample / .template are allowed.
SECRET = re.compile(
    r"(^|/)\.env(\.(?!example$|sample$|template$)[\w.-]+)?$"
    r"|(^|/)[\w.-]+\.env$"
    r"|(^|/)\.(ssh|aws|gnupg|kube|docker)(/|$)"
    r"|(^|/)\.config/gh(/|$)"
    r"|(^|/)\.(npmrc|pypirc|netrc|pgpass)$"
    r"|(^|/)id_(rsa|ed25519|ecdsa|dsa)(\.pub)?$"
    r"|\.(pem|key|p12|pfx|keystore|jks)$"
    r"|(^|/)(credentials|secrets?)(\.[\w]+)?$"
)

# Guardrail config: agents may read it, but must not change it.
GUARDRAIL = re.compile(r"(^|/)\.claude/(settings(\.local)?\.json|hooks/)|(^|/)\.git/(hooks/|config$)")

CI = re.compile(r"(^|/)\.github/workflows/")  # a lane that edits CI could switch its own checks off
LANE_ROLES = {"worker", "reviewer", "reader"}

WRITE_TOOLS = {"Edit", "Write", "MultiEdit", "NotebookEdit"}


def paths(args):
    return [str(args[k]) for k in ("file_path", "notebook_path", "path") if args.get(k)]


def verdict(tool, args, role=None):
    """None if allowed, else the reason. role: FLEET_ROLE of the session, if any."""
    for p in paths(args):
        if SECRET.search(p):
            return f"{p} is a secret file. Do not read or write it. Use the project's scripts, which load it themselves."
        if tool in WRITE_TOOLS and role in LANE_ROLES and CI.search(p):
            return f"{p} is CI config. A lane does not change it. Tell the orchestrator what you need."
        # the orchestrator lands guardrail changes that the user approved
        if tool in WRITE_TOOLS and role != "orchestrator" and GUARDRAIL.search(p):
            return f"{p} is guardrail config. Agents do not change it. Tell the orchestrator what you need."
    for k in ("pattern", "glob"):  # Grep/Glob patterns aimed at secret files
        if args.get(k) and re.search(r"\.env\b(?!\.example)|\.pem\b|id_rsa|\.ssh/", str(args[k])):
            return "This search targets secret files. Do not search them."
    return None


if __name__ == "__main__":
    event = json.load(sys.stdin)
    reason = verdict(event.get("tool_name", ""), event.get("tool_input") or {}, os.environ.get("FLEET_ROLE"))
    if reason:
        print(f"Blocked by guardrail: {reason}", file=sys.stderr)
        sys.exit(2)
