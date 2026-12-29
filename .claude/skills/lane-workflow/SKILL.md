---
name: lane-workflow
description: How a fleet worker, reviewer or reader does one lane. Work only in the given worktree, write tests, pass the project checks, commit, and write the PR description in a fixed structure. Use when a brief starts with "Task" and says "follow lane-workflow".
---

# Lane workflow

You were started by the fleet orchestrator for one task. Your brief says your role: **worker**, **reviewer** or **reader** (read-only: answer the question, change nothing).

## Worker

1. **Stay in your lane.** Work only inside your `--cwd` (a git worktree on branch `fleet/<task>`). Touch only
   the files in your Scope. Do not start other agents.
2. **Follow the project's own `CLAUDE.md`**, except where the brief says otherwise (fleet lanes are "delegate"
   mode: you write the code).
3. **Test and verify.** Write or change a test for every behavior you change, before or with the code. A bug
   fix gets a regression test that fails without the fix. Never delete, skip or loosen a test to make it pass.
   Mark code that implements a spec decision with a comment: `// spec <feature> D<n>`. Run
   `sh .claude/hooks/checks.sh` (typecheck, lint, tests, scans). For UI: before/after screenshots in `.fleet/`.
   You cannot finish while the checks fail: the Stop hook sends you back. Paste the last lines of the checks in
   your report.
4. **Commit** on your branch with explicit `git add <files>`. Never commit `.env` or anything secret. Never
   push. Never merge. You have no git login, and `gh` does not work. Do not change `.github/workflows` or
   `.claude/`: tell the orchestrator what you need.
   The sandbox lets you write only to your worktree and `/tmp`. A bare `mktemp` fails there: use
   `mktemp -d /tmp/lane.XXXXXX`.
5. **Write the PR description** to `.fleet/PR.md` (not committed; the orchestrator uses it as the merge
   message):

   ````markdown
   <one-line title>

   ## Why

   ## What changes (plain words)

   ## Behavior

   | Case | Before | After |

   ## Verification

   <commands and results; screenshot paths>

   ## Diagram

   ```mermaid
   <the change: components / data flow touched>
   ```

   ## Decision closed

   <spec decision number, or "none">
   ````

6. **Report** to the orchestrator with `hc send` (at most 15 lines): branch, commits, test result, open points.
7. **Review findings** come back via `hc send`. Fix them, re-run tests, update `.fleet/PR.md`, report again.

## Reviewer

Follow the `review-kit` skill. You did not write this code: check it, don't fix it. Report with `hc send`, first
line `APPROVE` or `CHANGES`, as review-kit shows.
