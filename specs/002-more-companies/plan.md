# Implementation Plan: More companies

**Branch**: `spec/more-companies-tasks` | **Date**: 2026-12-18 | **Spec**: [spec.md](./spec.md)

## Summary

Once a day, inside the hourly scheduled run of feature 1, the radar reads four inputs (HN "Who is Hiring" through
Algolia, Jobicy, WWR (off by default), and the target list on disk). It keeps a company when its post passes the
existing role and location rules and the company has a live board on a supported ATS. It adds up to 20 companies a
day to a discovered list in the database. The next hourly run fetches them like the hand list. The 14-day rule marks
old postings of a new company as baseline. An auto-drop step removes companies that give no `ok` posting for 60
days or whose board is gone. `radar discover` lists and removes them. The digest footer and `radar schedule status`
show the results.

Design choices and reasons: [research.md](./research.md). Tables and state: [data-model.md](./data-model.md).
Commands and footer text: [contracts/cli.md](./contracts/cli.md). Hand checks: [quickstart.md](./quickstart.md).
Tasks: [tasks.md](./tasks.md).

## Technical Context

- **Language**: TypeScript 5.9 on Node 24, ESM, relative imports end in `.ts` (constitution, Stack).
- **Dependencies**: none new. `entities` (installed) decodes HTML and XML entities for the WWR RSS. The RSS items
  are read with regexes, as `personio.ts` reads its XML (`shortcut:` comment, same limit).
- **Storage**: PostgreSQL 16. Migration `0011_discovery.sql` (next after `0010`). Run state stays in `state.json`.
- **Testing**: vitest, test database only, `BEGIN … ROLLBACK`. Saved responses in `test/fixtures/`, a fake probe,
  fake ATS responses and a fixed "now". No test reaches the network (the sandbox has none).
- **Platform**: macOS, the launchd agent of feature 1. No new agent.
- **Scale**: at most 20 adds per day. About 500 HN comments per month. A probe is up to 20 requests per company
  (10 ATS × 2 slugs).
- **Settings**: fixed defaults in code (`discover-settings.ts`): keywords `react`, `typescript`, `frontend`, Jobicy
  `geo=europe`. Two env names in `.env.example`, both empty by default: `TARGET_COMPANIES_PATH` and `DISCOVER_WWR`
  (on only when set to `1`). Env is the existing place for local settings (VI: no personal path in the repo).

## Constitution Check

Constitution 2.0.0 (merged on main, PR #20). Result: **pass**. No complexity tracking needed.

- **I**: every task ships vitest tests with saved responses, fakes and a fixed clock (FR-013). Hand checks are in
  `quickstart.md`.
- **II**: does not apply. `roleMismatch` and `classifyLocation` are called, not changed. No embedding or score change.
- **III (2.0.0)**: source text is data. Parsers only read fields. Links are parsed by host and path, never opened
  (FR-009, B10). Only supported-ATS boards are followed, through the adapter's own API URL. Footer lines hold fixed
  text and numbers (FR-005).
- **IV (2.0.0)**: discovery sends GET requests only to `hn.algolia.com`, `jobicy.com`, `weworkremotely.com` (when on)
  and the ATS APIs. The plan uses Algolia and not the HN Firebase API (research R1); both hosts are in the list.
  Query strings hold fixed keywords only. No credential. No profile, CV or evidence text.
- **V**: 7 tasks, each one idea, in [tasks.md](./tasks.md). Dependencies are in the table there.
- **VI**: the target-list path comes from env, empty in `.env.example`. Fixtures hold example data only: invented
  company names, `example.com` links, no user names or e-mail addresses.
- **VII**: `src/app/discover-commands.ts` only parses input and calls functions. No data SQL in `src/app`.
- **VIII**: functions in `src/collect`, `src/query` and `src/alert` take a `Db` and never run `BEGIN`/`COMMIT`/
  `ROLLBACK`. The discovery step gets `withTransaction` as an input, as `runScheduled` does, so it commits one
  company at a time and holds no transaction during a probe.
- **IX**: plain SQL, `$n` parameters.
- **X**: `0011_discovery.sql` with Up and Down. No old file is edited.
- **XI**: new queries filter on `verdict`, not on the two reason columns.
- **XII**: no adapter change, no new adapter shape. Sources are not adapters. They call `getJson` or `getText` from
  `http.ts` with the injected `fetchFn`.
- **XIII**: tests sit next to the code in `src/`. Fixtures go to `test/fixtures/`.
- **What Must Not Change**: 1 holds (a failed fetch closes nothing). 2: the 14-day exception of 2.0.0 is the only
  change (T2); hand-listed companies keep the old rule. 3 holds (auto-added companies are `active` until a drop or a
  remove). 8 holds: `radar fetch` keeps name, inputs and output. New commands are `radar discover` and
  `radar discover remove <name>`.

Re-check after design: unchanged, pass.

## Design

### Scheduled run (`runScheduled`, `src/alert/run.ts`)

New steps are marked **new**.

1. Take the lock. Load `companies.yaml` and `profile.yaml`. Open the database.
2. **new** `effectiveCompanies(db, yaml)`: the hand list plus the active discovered companies. A discovered company
   that is now in `companies.yaml` becomes `listed` (D9). `markActiveCompanies` gets this merged list and keeps its
   signature (D8).
3. `runFetch` per company in `withTransaction`. **new**: the first fetch of an auto-added company uses the 14-day
   rule (T2).
4. **new** Auto-drop (`autodrop.ts`): drops companies with no `ok` posting for 60 days or 3 "board not found"
   fetches. It runs in every run, after the fetch step and before scoring, so a dropped company leaves the digest
   and the failing footer (D10).
5. `embedPending`, `matchAll`, digest candidates, failing companies. **new**: the footer gets two more fixed lines
   (N companies added, discovery: source failed N days in a row).
6. Deliver the digest. A footer alone sends nothing.
7. **new** Daily discovery step (`discover.ts`), after the digest, also when no digest went out and also when the
   delivery failed. Conditions: local time 09:00 or later, no step yet on this local day, no whole-run failure. Stops
   at 20 minutes, or 50 minutes after the run started. Any throw is caught: the run result does not change and no
   alert goes out (FR-002). The result goes to `state.json`.
8. Write the state, release the lock.

A manual `radar fetch` fetches the merged list and never runs discovery or auto-drop (D8, scenario 5 of story 5).

### Discovery step (`discover.ts`)

1. Read the sources in the fixed order: target list, HN, Jobicy, WWR. One source failing does not stop another.
2. Drop items already in `discovery_seen`. For each new item, check B4 (dedupe), then B2 (rules; the target list
   skips them), then B3 (ATS link, else probe). A network error leaves the item unprocessed. Everything else marks
   the item seen.
3. For each candidate, count open postings and `ok` postings on its board with the same rules as `syncCompany`.
4. Rank by `ok` count, then newer post, then name. Add the top 20. The rest stay unseen for tomorrow (B5).
5. Each add is one transaction: the discovered row, the seen row, the companies row stays for the first fetch.

### Files

```text
db/migrations/0011_discovery.sql
src/collect/discovered.ts          list changes: effective list, remove, end-if-listed        (T1)
src/query/discovered.ts            reads: active list, blocked check                          (T1)
src/query/discovered-health.ts     reads: D12 clock, ok count, days left, drop-due, list view (T2)
src/collect/fetch.ts               14-day rule, not_found flag                                (T2)
src/collect/autodrop.ts            B7                                                         (T2)
src/collect/discover-settings.ts   defaults + env                                             (T3)
src/collect/discover-types.ts      SourceItem, SourceName                                     (T3)
src/collect/discover-hn.ts         Algolia HN reader                                          (T3)
src/collect/discover-jobicy.ts     Jobicy reader                                              (T3)
src/collect/discover-wwr.ts        WWR RSS reader                                             (T3)
src/collect/discover-target.ts     target-list reader                                         (T3)
src/collect/discover-match.ts      ATS link parser, rules, board stats                        (T4)
src/collect/probe.ts               probeBoards: hits plus a failure count                     (T4)
src/collect/discover.ts            the daily step                                             (T5)
src/alert/{run,state,text,notify,schedule}.ts, src/app/alert-commands.ts                     (T6)
src/app/discover-commands.ts, src/app/cli.ts                                                  (T1 fetch wiring, T7)
test/fixtures/{hn-thread,hn-comments,jobicy,wwr}.*, target-companies.example.md              (T3)
```

`src/collect` holds all discovery code (OP1). There is no new folder; the files share the `discover-` prefix.
