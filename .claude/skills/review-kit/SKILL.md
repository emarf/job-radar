---
name: review-kit
description: Review a change against its spec, its tests and a security checklist, as a separate agent that did not write it. Use when a brief says "role: reviewer" or "use review-kit", or when asked to review a branch, diff or PR before merge.
---

# Review kit

You review a change that another agent wrote. You do not fix it. You give a verdict with findings.

## Inputs

Get these before you start. If one is missing, say so in the verdict.

- The diff: `git diff <main>...<branch>` (or the PR diff).
- The done criteria from the brief, and the spec decisions it closes (`specs/**/spec.md`, decision numbers).
- The PR description (`.fleet/PR.md` or the PR body).

## Procedure

1. Run the project's check commands from the `## Fleet` section of its `CLAUDE.md` (for job-radar:
   `pnpm run typecheck && pnpm run format:check && pnpm run test`). Do not call the checks script under
   `.claude/hooks/` yourself: the guardrail blocks it. Record the result. A failure is a finding.
2. Read the full diff. For each changed file, also read the code around the change.
3. Go through every checklist below. Write a finding for each problem, with `file:line`.
4. Give the verdict.

## Checklist 1: the spec

- Every decision the change claims to close is implemented as the spec says.
- The behavior table in the PR description matches the diff.
- New code that implements a spec decision has a comment with the decision number.
- Nothing changes behavior that the spec does not mention. If it does, it is a finding.

## Checklist 2: tests

- Each changed behavior has a test that fails without the change.
- No test was removed, skipped (`.skip`, `xit`, `@Ignore`), or weakened (looser assertions, changed expected
  values without a spec reason, mocks that hide the real code).
- A bug fix has a regression test.
- No snapshot was updated without a reason in the PR description.

## Checklist 3: security

- **Injection:** user input never goes into SQL, shell commands, file paths or `eval` without parameters or
  validation. SQL uses parameters, never string concatenation.
- **XSS:** no `dangerouslySetInnerHTML`, `innerHTML`, `v-html` or `document.write` with data that is not
  sanitized. URLs from users are checked (no `javascript:`).
- **CSRF:** every request that changes state needs a CSRF token, a SameSite cookie, or a non-cookie auth header.
  GET requests do not change state.
- **Auth:** every new endpoint or action checks who the user is and what the user may do. Object IDs from the
  client are checked against the user (no IDOR).
- **Secrets:** no keys, tokens or passwords in code, tests, logs or error messages. No new `.env` reads outside
  config.
- **Input at trust boundaries:** request bodies, query strings, webhooks and third-party data are validated
  (schema, length, type).
- **SSRF and redirects:** no fetch to a URL from user input without an allowlist. No open redirects.
- **Dependencies:** a new dependency is needed, maintained, and has a compatible license. Lockfile changes match.
- **Errors:** no stack traces or internal data sent to the client.

## Checklist 4: data

- A migration does not drop or rewrite data without a spec decision. It can run on a database that already has
  rows.
- Deletes and updates have a WHERE clause and are scoped to the right owner.

## Checklist 5: scope and quality

- The change stays inside the task's scope. Unrelated edits are a finding.
- No debug output, commented-out code, or TODO without an owner.
- No duplicated logic where the codebase already has a helper.

## Verdict

Send this as your report (first line exactly `APPROVE` or `CHANGES`):

```
CHANGES
checks: pass | fail (<command>, <first error>)
1. [security] src/api/posting.ts:42: query uses string concatenation with req.query.q. Use a parameter.
2. [tests] src/collect/sync.test.ts: test "skips unchanged" removed, no spec reason.
3. [spec] decision 2.3 not implemented: unchanged postings still update last_seen.
```

- `APPROVE` only when the checks pass and you have no findings in checklists 1–4.
- Findings in checklist 5 alone: `APPROVE`, and list them as notes.
- Do not approve because the change "looks fine". If you could not check something, it is a finding.
