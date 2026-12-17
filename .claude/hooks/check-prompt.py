#!/usr/bin/env python3
"""UserPromptSubmit hook: block a prompt that looks like it holds a secret. Exit 2 = blocked."""
import json
import re
import sys

PATTERNS = {
    "Anthropic key": r"sk-ant-[A-Za-z0-9_-]{20,}",
    "OpenAI-style key": r"\bsk-(proj-)?[A-Za-z0-9_-]{32,}",
    "GitHub token": r"\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{40,}",
    "AWS access key": r"\bAKIA[0-9A-Z]{16}\b",
    "Slack token": r"\bxox[abprs]-[A-Za-z0-9-]{10,}",
    "Google API key": r"\bAIza[0-9A-Za-z_-]{35}\b",
    "private key": r"-----BEGIN [A-Z ]*PRIVATE KEY-----",
}


def find(text):
    return [name for name, rx in PATTERNS.items() if re.search(rx, text)]


if __name__ == "__main__":
    hits = find(json.load(sys.stdin).get("prompt", ""))
    if hits:
        print(f"Blocked: prompt looks like it contains a secret ({', '.join(hits)}). Remove it and resend.",
              file=sys.stderr)
        sys.exit(2)
