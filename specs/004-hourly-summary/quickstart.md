# Quickstart: A Telegram report every hour

Needs `pnpm run db:up` and `pnpm run db:migrate:test`. No network is needed.

1. **All checks**: `sh .claude/hooks/checks.sh`.
2. **Counts**: `pnpm vitest run src/query/summary-counts.test.ts`. The counts equal `listNewPostings` with
   `includeDropped` for the same window.
3. **Texts**: `pnpm vitest run src/alert/text.test.ts src/alert/notify.test.ts`. Story 1 scenario 1 text, the 60-posting
   digest, and no other line.
4. **Window, setting, state**: `pnpm vitest run src/alert/summary.test.ts src/alert/state.test.ts`.
5. **Runs**: `pnpm vitest run src/alert/run.test.ts`. Stories 1 to 5: a quiet hour, a digest, a Telegram failure then a
   long window, `HOURLY_SUMMARY=0`, a failed run.
6. **Status**: `pnpm vitest run src/alert/schedule.test.ts`.
7. **By hand on the Mac, after merge** (real Telegram):
   - `pnpm radar schedule run`, then read the message in Telegram and `pnpm radar schedule status`.
   - Set `HOURLY_SUMMARY=0` in `.env`, run again: no message when nothing is new.
