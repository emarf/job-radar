#!/usr/bin/env python3
"""PreToolUse hook for Bash.

Blocks commands that can destroy data, leak secrets or change the guardrails.
Exit 2 = blocked; the message on stderr goes to the agent.
shortcut: regex on the command text, so a determined agent can obfuscate a command (base64, eval). The sandbox
(no secrets and no production database in the agent's environment) is the real limit; this hook catches mistakes.
"""
import json
import re
import sys

GUARD = r"(\.claude/(settings(\.local)?\.json|hooks/)|\.git/hooks/)"

RULES = [
    # secrets
    (r"(^|[\s/'\"=<])[\w.-]*\.env(\.(?!example\b|sample\b|template\b)[\w.-]+)?(?=$|[\s'\";|&)<>])",
     "The command touches a .env file. Use the project's scripts, which load it themselves."),
    (r"~/\.(ssh|aws|gnupg|kube|config/gh)\b|\$HOME/\.(ssh|aws|gnupg)\b|\bid_(rsa|ed25519)\b|\.pem\b",
     "The command touches keys or credentials."),
    (r"(^|[;&|]\s*)(printenv|env)\s*($|[;&|>])|\bset\s*\|", "Do not dump environment variables: they can hold secrets."),
    (r"\$\{?\w*(TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|PRIVATE_KEY)\w*\}?", "Do not read secret environment variables."),
    # guardrails
    # Running or reading the guardrails is fine (sh .claude/hooks/checks.sh); changing or skipping them is not.
    (r"--no-verify\b|core\.hooksPath|>{1,2}\s*\S*GUARD|\b(tee|cp|mv|ln|install|rsync)\b[^;&|]*GUARD|"
     r"\b(sed|perl)\s+-\w*i[^;&|]*GUARD|\b(rm|chmod|chown|touch|truncate|unlink)\b[^;&|]*GUARD|"
     r"\bgit\s+(checkout|restore|rm|mv|reset)\b[^;&|]*GUARD".replace("GUARD", GUARD),
     "Agents do not change or skip guardrails and git hooks. Tell the orchestrator what you need."),
    # destructive file and git operations
    (r"\brm\s+(-\S+\s+)*-\w*[rR]\w*(\s+\S+)*?\s+(/|~|\$HOME|\.\.|\*)(\s|/|$)",
     "Recursive delete outside the project. Delete only files inside your worktree, by name."),
    (r"\bgit\s+push\b.*(\s--force\b|\s-f\b|\s--force-with-lease\b|\s\+\w)", "Force push rewrites shared history."),
    (r"\bgit\s+push\b.*\s(main|master)\b", "Do not push to the main branch. The orchestrator merges."),
    (r"\bgit\s+(branch\s+-D|update-ref\s+-d)\s+(main|master)\b", "Do not delete the main branch."),
    (r"\bgit\s+filter-(branch|repo)\b", "Do not rewrite history."),
    # supply chain and system
    (r"\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba|z)?sh\b", "Do not pipe a download into a shell."),
    (r"\b(npm|pnpm|yarn|bun)\s+publish\b|\bcargo\s+publish\b|\btwine\s+upload\b", "Do not publish packages."),
    (r"(^|[;&|]\s*)sudo\b", "Do not use sudo."),
    (r"\bchmod\s+(-R\s+)?0?777\b", "Do not make files world-writable."),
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
COMPILED = [(re.compile(rx, re.IGNORECASE), why) for rx, why in RULES]
SQL = [(re.compile(rx, re.IGNORECASE), why) for rx, why in SQL_RULES]

DB_CLIENT = re.compile(r"(^|[;&|(]\s*)(psql|pg_dump|pg_restore|mysql|mysqldump|mongosh|mongo|redis-cli)\b")
# SQL text only matters where it can reach a database: a client, an ORM runner, or an npm script.
REACHES_DB = re.compile(r"\b(psql|mysql|mongosh|mongo|redis-cli|sqlite3|knex|sequelize|typeorm|prisma\s+db\s+execute)\b|\bnode\s+-e\b|\bnpm\s+run\b|\bnpx\b|\bdropdb\b|\bdropuser\b", re.IGNORECASE)
SAFE_DB = re.compile(r"(localhost|127\.0\.0\.1|\[::1\])[^\s'\"]*test|test[^\s'\"]*(localhost|127\.0\.0\.1)", re.IGNORECASE)


def verdict(command):
    """None if allowed, else the reason."""
    for rx, why in COMPILED:
        if rx.search(command):
            return why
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
    reason = verdict((event.get("tool_input") or {}).get("command", ""))
    if reason:
        print(f"Blocked by guardrail: {reason}", file=sys.stderr)
        sys.exit(2)
