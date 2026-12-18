# Quickstart: More companies

Needs `pnpm run db:up` and `pnpm run db:migrate:test`. No network is needed.

1. **All checks**: `sh .claude/hooks/checks.sh`. Passes with the new tests.
2. **Discovery step with fixtures**: `pnpm vitest run src/collect/discover.test.ts`. Covers scenarios 1 to 10 of
   story 1, the target list (story 2) and a failing source (story 5).
3. **14-day rule**: `pnpm vitest run src/collect/fetch.test.ts`. Posting A (3 days) and C (no date) are new, B (40 days)
   is baseline.
4. **Auto-drop**: `pnpm vitest run src/collect/autodrop.test.ts`. 61 days drops, 20 days keeps, three 404 drop,
   three connection errors keep.
5. **Run order and footer**: `pnpm vitest run src/alert/run.test.ts src/alert/text.test.ts`. Discovery runs once a
   day after 09:00 and after the digest. A source failing 3 days adds the footer line.
6. **By hand on the Mac, after merge** (needs the real network and Raman's files):
   - `pnpm run db:migrate up`
   - `TARGET_COMPANIES_PATH=<path> pnpm radar schedule run`, then `pnpm radar discover` and
     `pnpm radar schedule status`.
   - `pnpm radar discover remove <name>` for one listed company, then `pnpm radar discover` again.
   - WWR stays off until Raman sets `DISCOVER_WWR=1` after reading the WWR terms.
