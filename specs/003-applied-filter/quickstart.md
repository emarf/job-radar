# Quickstart: Hide postings already applied to (Notion)

Needs `pnpm run db:up` and `pnpm run db:migrate:test`. No network is needed for steps 1 to 6.

1. **All checks**: `sh .claude/hooks/checks.sh`. Passes with the new tests.
2. **Match rules**: `pnpm vitest run src/collect/applied-match.test.ts`. Story 1 scenarios 2, 3, 4, 7, 8, 11 and
   story 2 scenarios 5 to 8, with no database.
3. **Notion read**: `pnpm vitest run src/collect/notion-applied.test.ts`. The fake fetch serves the saved answers of
   `test/fixtures/notion-*.json`. Covers pagination, a failed second page, 401, 500, a broken body, a time-out by
   fake timers, a missing property, the allowed-requests list and the fake token `secret_abc`.
4. **Copy of the rows**: `pnpm vitest run src/collect/applied-store.test.ts src/query/applied.test.ts`. Replace in
   one transaction; a failed read keeps the copy; Up, Down, Up of `0012`.
5. **Digest, run and status**: `pnpm vitest run src/alert/run.test.ts src/alert/text.test.ts src/alert/schedule.test.ts
src/alert/applied-refresh.test.ts`. Story 1 scenarios 1, 5, 6, 9, 10; story 2 scenarios 1 to 4 and 9; story 4
   scenarios 1 to 5 and 7 to 10.
6. **`radar new` marks**: `pnpm vitest run src/app/new-marks.test.ts`. Story 3, all four scenarios.
7. **By hand on the Mac, after merge** (needs the real network and Raman's token):
   - In Notion: share "Job Applications 2026" with the integration (Connections menu of the database).
   - Put `NOTION_TOKEN` and `NOTION_DATA_SOURCE_ID` in `.env`. `pnpm run db:migrate up`.
   - `pnpm radar fetch`, then `pnpm radar schedule status`: expect `Notion: ok, <N> rows, <time>`.
   - `pnpm radar new --since 4w`: postings of rows with "In progress" show `[applied]`.
   - Empty `NOTION_TOKEN`, then `pnpm radar schedule status`: expect `Notion: off (missing NOTION_TOKEN)`.
   - Replace one saved answer in `test/fixtures/` with a real one (names changed) if the shapes differ.
