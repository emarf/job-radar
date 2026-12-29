#!/usr/bin/env python3
"""PreToolUse hook for Bash.

Blocks commands that can destroy data, leak secrets or change the guardrails.
Exit 2 = blocked; the message on stderr goes to the agent.
shortcut: regex on the command text, so a determined agent can obfuscate a command (base64, eval). The sandbox
(no secrets and no production database in the agent's environment) is the real limit; this hook catches mistakes.
"""
import json
import os
import re
import sys

# The guardrails: hook scripts, settings, git hooks and git config, and the .claude folder as a whole.
GUARD_PATH = re.compile(r"\.claude(/(settings(\.local)?\.json|hooks)\b|/?(?=$|[\s'\";|&)]))|\.git/(hooks|config)\b")
CI_PATH = re.compile(r"\.github/workflows\b")
# Allowlist, not a denylist: a command that names a guardrail path may only read or run it. There are too many ways
# to write a file (sed -E -i, perl -i, find -delete, dd, patch, python -c ...) to list them all.
READ_ONLY = {"cat", "less", "more", "head", "tail", "grep", "egrep", "rg", "ls", "stat", "file", "wc", "diff", "cmp",
             "shasum", "sha256sum", "md5", "realpath", "readlink", "jq", "test", "[", "sh", "bash",
             "echo", "printf", "gh"}  # echo and gh write no local file; > and | xargs are caught before
READ_ONLY_GIT = {"diff", "log", "show", "status", "add", "commit", "blame", "ls-files", "ls-tree", "grep",
                 "check-ignore"}
CI_WHY = ("A lane does not change CI config (.github/workflows). It may only read it (cat, grep, git diff). "
          "Tell the orchestrator what you need.")
SKIP_CHECKS = re.compile(r"--no-verify\b|core\.hooksPath|\bgit\s+commit\b[^;&|\n]*\s-[a-zA-Z]*n[a-zA-Z]*\b")
GUARD_WHY = ("Agents do not change or skip guardrails and git hooks. A command that names .claude, .claude/hooks, "
             ".claude/settings*.json, .git/hooks or .git/config may only read or run them (cat, grep, ls, diff, "
             "sh <script>, git diff/log/add/commit). Tell the orchestrator what you need.")


def without_heredocs(command, runs):
    """The command without heredoc bodies: a body is data (a brief, a note), unless it feeds a program in `runs`."""
    return re.sub(r"([^\n]*<<-?\s*['\"]?(\w+)['\"]?[^\n]*\n)(.*?\n)\s*\2\s*(?=\n|$)",
                  lambda m: m.group(0) if re.search(r"\b(" + runs + r")\b[^\n]*<<", m.group(1)) else m.group(1),
                  command, flags=re.S)


QUOTED = r"""'[^']*'|"(?:[^"\\]|\\.)*\""""
SUBSHELL = re.compile(r"\$\([^()]*\)|`[^`]*`")  # it runs, also inside double quotes
# hc send <terminal> "text", git commit -m "text", gh ... --body "text"
MESSAGE = re.compile(r"""(\bhc\s+send\s+(?:--?\S+\s+)*[^\s'"`]+|\s(?:-[a-zA-Z]*m|--message|--body|--title))\s+("""
                     + QUOTED + ")", re.S)


def quoted_as(string, text):
    """`text` in place of a quoted string, plus the commands that the string runs."""
    if string[0] == "'":
        return text
    if re.search(r"\$\(|`", SUBSHELL.sub("", string)):
        return string  # nested: leave it as it is
    return text + "".join(" " + s for s in SUBSHELL.findall(string))


def as_run(command):
    """The command without the text that it only passes on: messages, and file bodies in heredocs. If the command also
    runs a shell script, the bodies stay, because the script can come from one of them."""
    text = MESSAGE.sub(lambda m: m.group(1) + " " + quoted_as(m.group(2), "TEXT"), command)
    short = without_heredocs(text, "sh|bash|zsh|python3?|perl|node|ruby|psql|mysql|mongosh?|sqlite3")
    return text if re.search(r"(^|[;&|(\n])\s*(sh|bash|zsh|source|\.)\s", short) else short


def guard_verdict(command, path=GUARD_PATH, why=GUARD_WHY):
    """None if the command only reads or runs files under `path`, else the reason."""
    text = without_heredocs(command, "sh|bash|zsh|python3?|perl|node|ruby")
    if not path.search(text):
        return None
    if len(path.findall(text)) > len(path.findall(without_heredocs(command, "sh|bash|zsh"))):
        return why  # a script for python, node ... names the path
    if re.search(r">{1,2}\s*\S*(" + path.pattern + ")", text) or re.search(r"\bxargs\b|\|\s*(ba|z)?sh\b", text):
        return why
    # | ; & inside quotes (a search pattern) do not start a new command; `sh -c "..."` is caught by its -c below
    text = without_heredocs(text, "sh|bash|zsh")
    text = re.sub(QUOTED, lambda m: quoted_as(m.group(0), re.sub(r"[|;&()\n]", " ", m.group(0))), text, flags=re.S)
    for seg in re.split(r"&&|\|\||[;|&\n()`]|\$\(", text):
        if not path.search(seg):
            continue
        words = [w for w in seg.split() if not re.match(r"^\w+=", w)]
        while words and words[0] in ("sudo", "env", "command", "nohup", "time", "exec", "do", "then", "else", "if", "!", "{"):
            words = words[1:]
        if len(words) > 2 and words[0] == "timeout" and words[1][:1].isdigit():
            words = words[2:]
        cmd = os.path.basename(words[0]) if words else ""
        if cmd == "git":
            sub = [w for w in words[1:] if not w.startswith("-")]
            if "-C" in words:  # git -C <dir> <sub>
                sub = sub[1:]
            if sub and sub[0] in READ_ONLY_GIT:
                continue
        elif cmd == "find":
            if not re.search(r"\s-(delete|exec|execdir|ok|okdir|fprint\w*)\b", seg):
                continue
        elif cmd == "hc":  # a brief may name the checks script: hc send, or hc run of a claude agent
            if len(words) > 1 and (words[1] == "send" or (words[1] == "run" and {"claude", "fleet-lane"} & set(words))):
                continue
        elif cmd in ("sh", "bash"):
            if "-c" not in words[1:]:
                continue
        elif cmd in READ_ONLY:
            continue
        return why
    return None


# git with its global options: git -C <dir> push, git -c <key=value> push
GIT = r"git\s+(?:-[cC]\s+\S+\s+|-(?![cC]\s)\S+\s+)*"  # each option matches in one way only: no slow backtracking
# A lane (a worker, reviewer or reader of the fleet) works without the git login. The launcher takes the login away;
# these rules give the agent the reason instead of a login error.
LANE_ROLES = {"worker", "reviewer", "reader"}
AT_START = r"(?:^|[;&|(`\n]|-c\s+['\"])\s*(?:(?:env|command|exec|nohup|time)\s+)*(?:\w+=\S*\s+)*"
LANE_RULES = [
    (AT_START + GIT + r"push\b", "A lane does not push. Commit on your branch and report. The orchestrator pushes."),
    (AT_START + r"(?:git\s+credential\b|git[\s-]+credential-\w+|gh\s+auth\s+token\b)",
     "A lane does not read the git login. Tell the orchestrator what you need."),
]

RULES = [
    # secrets
    (r"(^|[\s/'\"=<])[\w.-]*\.env(\.(?!example\b|sample\b|template\b)[\w.-]+)?(?=$|[\s'\"`;|&)<>])",
     "The command touches a .env file. Use the project's scripts, which load it themselves."),
    (r"~/\.(ssh|aws|gnupg|kube|config/gh)\b|\$HOME/\.(ssh|aws|gnupg)\b|\bid_(rsa|ed25519)\b|\.pem\b",
     "The command touches keys or credentials."),
    (r"\$\{?\w*(TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|PRIVATE_KEY)\w*\}?", "Do not read secret environment variables."),
    # destructive file and git operations
    (r"\brm\s+(-\S+\s+)*-\w*[rR]\w*([ \t]+[^\s;&|]+)*?[ \t]+(/|~|\$HOME|\.\.|\*)([\s/;&|]|$)",
     "Recursive delete outside the project. Delete only files inside your worktree, by name."),
    (r"\b" + GIT + r"push\b[^;&|\n]*(\s--force\b|\s-f\b|\s--force-with-lease\b|\s\+\w)",
     "Force push rewrites shared history."),
    (r"\b" + GIT + r"push\b[^;&|\n]*[\s:](refs/heads/)?(main|master)(?=$|[\s'\";|&)])",
     "Do not push to the main branch. The orchestrator merges."),
    (r"\bgit\s+(branch\s+-D|update-ref\s+-d)\s+(main|master)\b", "Do not delete the main branch."),
    (r"\bgit\s+filter-(branch|repo)\b", "Do not rewrite history."),
    # supply chain and system
    (r"\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba|z)?sh\b", "Do not pipe a download into a shell."),
    (r"\b(npm|pnpm|yarn|bun)\s+publish\b|\bcargo\s+publish\b|\btwine\s+upload\b", "Do not publish packages."),
    (r"\bchmod\s+(-R\s+)?0?777\b", "Do not make files world-writable."),
]
BARE_RULES = [
    (r"(^|[;&|'\"]\s*)(printenv|env)\s*($|[;&|>])|\bset\s*\|",
     "Do not dump environment variables: they can hold secrets."),
    (r"(^|[;&|'\"]\s*)sudo\b", "Do not use sudo."),
]
SQL_RULES = [
    (r"\b(drop\s+(table|database|schema|index|view)|truncate\s+(table\s+)?\w)", "Destructive SQL (DROP/TRUNCATE)."),
    (r"\bdelete\s+from\s+[\w.\"]+\s*(;|$|['\"])", "DELETE without WHERE removes every row."),
    (r"\bupdate\s+[\w.\"]+\s+set\b(?!.*\bwhere\b)", "UPDATE without WHERE changes every row."),
    (r"\b(dropdb|dropuser)\b|\bmongo(sh)?\b.*dropDatabase|\bredis-cli\b.*\bflush(all|db)\b",
     "The command drops a database."),
    (r"\bmigrat\w*[\s:-]+(down|reset|rollback|undo)\b|\bdb:(rollback|reset|drop)\b|"
     r"\bprisma\s+(migrate\s+reset|db\s+push\b.*--force-reset)|\bdrizzle-kit\s+drop\b",
     "Migration rollback or reset destroys data. Write a new forward migration."),
]
LANE = [(re.compile(rx), why) for rx, why in LANE_RULES]
BARE = [(re.compile(rx), why) for rx, why in BARE_RULES]
COMPILED = [(re.compile(rx, re.IGNORECASE), why) for rx, why in RULES]
SQL = [(re.compile(rx, re.IGNORECASE), why) for rx, why in SQL_RULES]

DB_CLIENT = re.compile(r"(^|[;&|(]\s*)(psql|pg_dump|pg_restore|mysql|mysqldump|mongosh|mongo|redis-cli)\b")
# SQL text only matters where it can reach a database: a client, an ORM runner, or an npm script.
REACHES_DB = re.compile(r"\b(psql|mysql|mongosh|mongo|redis-cli|sqlite3|knex|sequelize|typeorm|prisma\s+db\s+execute)\b|\bnode\s+-e\b|\bnpm\s+run\b|\bnpx\b|\bdropdb\b|\bdropuser\b", re.IGNORECASE)
SAFE_DB = re.compile(r"(localhost|127\.0\.0\.1|\[::1\])[^\s'\"]*test|test[^\s'\"]*(localhost|127\.0\.0\.1)", re.IGNORECASE)


def verdict(command, role=None):
    """None if allowed, else the reason. role: FLEET_ROLE of the session, if any."""
    command = as_run(command)
    if role in LANE_ROLES:
        for rx, why in LANE:
            if rx.search(command):
                return why
        ci = guard_verdict(command, CI_PATH, CI_WHY)
        if ci:
            return ci
    if role == "orchestrator":  # it writes boards and notes with heredocs; the text in them is not a command
        command = without_heredocs(command, "sh|bash|zsh")
    for rx, why in COMPILED:
        if rx.search(command):
            return why
    # words like env and sudo appear in search patterns: look outside quotes, except in `sh -c "..."`
    bare = re.sub("(?<!-c )(?:" + QUOTED + ")", lambda m: quoted_as(m.group(0), "TEXT"), command, flags=re.S)
    for rx, why in BARE:
        if rx.search(bare):
            return why
    if SKIP_CHECKS.search(command):
        return GUARD_WHY
    # the orchestrator lands guardrail changes that the user approved
    guard = guard_verdict(command) if role != "orchestrator" else None
    if guard:
        return guard
    if REACHES_DB.search(command):
        for rx, why in SQL:
            if rx.search(command):
                return why
    if DB_CLIENT.search(command) and not SAFE_DB.search(command):
        return ("Database clients may only connect to a local test database (localhost, name with 'test'). "
                "Use the project's test command for anything else.")
    return None


if __name__ == "__main__":
    event = json.load(sys.stdin)
    reason = verdict((event.get("tool_input") or {}).get("command", ""), os.environ.get("FLEET_ROLE"))
    if reason:
        print(f"Blocked by guardrail: {reason}", file=sys.stderr)
        sys.exit(2)
