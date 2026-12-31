# Job Radar: project brief, design and plan

Single handoff document for the agent that works with Raman on this project. Read it top to bottom before the first
answer. Written 2026-11-19 in his job-search workspace (`~/work/cv_improver`), where the idea, design and plan were
agreed. That workspace stays for interview prep; this project is worked on separately.

# Part 0. Context for the agent

### Who you're working with

- Raman, senior frontend engineer, 6+ years with React and TypeScript, B2B products and internal platforms
  (BrainRocket, Zebrunner). Laid off in October 2026, now job hunting in Poland (remote or Warsaw).
- Growing into full stack. Backend so far: Node.js in production (test-reporting agents, Atlassian Forge functions),
  NestJS + PostgreSQL in pet projects. Learning backend in `~/work/backend/exercises` (TypeScript + Postgres + Prisma:
  SQL, schema, API, auth, indexes, keyset pagination, transactions and concurrency).
- Writes the project in **TypeScript on Node 24**, the stack he already uses in `backend/exercises`
  (native `.ts` execution, `pg`, plain SQL, Prettier). See the stack decision below.
- Talk to him in Russian. Code, commit messages, README and docs in English.
- He's under interview pressure (Box, Dropbox in progress). Be direct and factual; point out weak spots plainly;
  no cheerleading.

### Why this project exists (two goals, both required)

1. **Learning.** Embeddings and vector search (pgvector), hybrid search, RAG-style context building, MCP, and backend
   design (sync, change detection, evaluation), on a real problem rather than tutorials.
2. **A finished, public portfolio project** he uses himself and can talk about in interviews:
   "Job postings reach LinkedIn days late, so I built a radar that reads the companies' hiring systems directly,
   ranks new postings against my profile, and lets Claude Code explain the fit through MCP."
   Success = it runs on his real company list every day, the README tells that story with real evaluation numbers,
   and he can explain every design choice himself.

### How to work with him

- **He writes the code.** You review, explain, and answer questions. When he's stuck, give hints in words first
  (what to look at, which concept or library call), not finished code. Show code only if he asks for it after
  trying. (If he tells you he wants a different mode, follow him.)
- One task at a time from Part 2. Before a task: say in two or three lines what it teaches and why it matters.
  After a task: review his diff (correctness, idioms, tests), then he commits.
- Routine plumbing (fixtures, boilerplate, config) the agent may write when he asks; the design-carrying code is his.
- Keep the interview angle: after each milestone, help him write 2–3 sentences he could say about it in an
  interview (what he built, one trade-off, one number).
- Time budget: about 8 hours a week next to interview prep. If a week is lost to interviews, the plan just shifts.
  Protect scope: anything not in the plan goes to the "v2 ideas" list, not into the current milestone.

### Hard rules

- Never commit personal data: `companies.yaml`, `profile.yaml`, `.env`, or anything from `~/work/cv_improver/career/`
  (profile, evidence base, postings, target-companies list). The repo ships example files only.
- Pay, residence-permit and other private notes from his profile are never turned into facts or returned by a tool.
- No scraping of sites without a public API (LinkedIn, justjoin.it, pracuj.pl). No LinkedIn automation of any kind.
- No Claude API key. The one LLM call inside the radar is the experience check, which uses `claude -p` on his
  subscription (specs/005-experience-fit, since 2026-12-21). Raman starts it by hand, or the hourly run starts it for
  new postings after he turned it on with `radar check auto on`, at most 30 calls per local day
  (specs/006-auto-check, since 2026-12-28).
  Explanations are written by Claude Code through MCP.
- Commits: explicit `git add <paths>`, never `git add -A`; don't push unless he asks.

### Where things are

- New repo (to create in Task 1): `~/work/job-radar`.
- His data (read only, local): `~/work/cv_improver/career/profile.md`, `career/evidence-base.md`,
  `career/jobs/*/posting.md` (about 30 past applications).
- His backend practice repo (for comparisons and reused ideas): `~/work/backend/exercises`.

### Stack decision (2026-11-21, final)

The project started in Python (Tasks 1–2 were done in it) and was moved to TypeScript after two days. Reason: the main
goal is a finished project he can explain line by line; fighting a new language's syntax slowed every task and taught
little that matters in interviews. No interviewer asked for Python. Revisit only if a concrete job offer requires
Python, and then as a separate v2 module, not a rewrite.

Part 1 is the agreed design (the "what" and "why"). Part 2 is the step-by-step plan (the "how").

---

# Part 1. Design

Approved by Raman on 2026-11-19.

### Intent

A small service that finds new job postings straight from companies' hiring systems (Greenhouse, Lever, Ashby, Recruitee, Workable),
hours or days before they reach LinkedIn and job boards, ranks them against the candidate's own profile, and
explains each match with facts from that profile. Claude Code (in the `cv_improver` workspace) uses it through MCP.

Why: two goals at once.

1. **Learn** embeddings and vector search, RAG and MCP on a real problem, not a tutorial.
2. **Use it** in his own job search now, and later **show it** as a portfolio project with a clear story:
   "postings reach LinkedIn late, so I built a radar that reads the hiring systems directly".

Budget: about 8 hours a week, next to interview prep. v1 in about 4 weeks, one milestone a week; each milestone
must be useful on its own.

### Goals (v1)

- Fetch postings for a configured list of companies from the public job-board APIs of Greenhouse, Lever, Ashby,
  Recruitee and Workable (international companies hiring in Poland/EU and Polish product companies).
- Store them in Postgres; detect new, changed and closed postings between runs.
- Search postings by keywords and by meaning (hybrid search), with filters: remote / Poland / location, keywords
  in the stack, posted since.
- Rank postings against the candidate profile and give a short fit explanation that cites profile facts.
- Measure ranking quality with a small evaluation set built from his past applications.
- Expose search and "new matches" as MCP tools that Claude Code can call.

### Non-goals (v1)

- No web UI or dashboard (v2: React UI, applications-per-week view; Notion stays out of v1).
- No LinkedIn, ever: no scraping or automation (same rule as `career/poland.md`).
- No auto-apply, no emails, no notifications.
- No ACP or multi-agent setups.
- No hosting; runs locally (Docker Compose for Postgres).
- No scraping of sites without a public API (justjoin.it, LinkedIn, pracuj.pl). HN "Who is Hiring" is a stretch
  source, only if a milestone finishes early.
- No company discovery in v1: the radar only watches companies in `companies.yaml`. Being early works only for
  watched companies, so the list is the main lever (see Sources).

### Anti-goals (a failure even if it works)

- His real profile, evidence base, company list or application history ends up in the public repo.
- The fit explanation invents facts that are not in the profile (it must cite, or say "no evidence").
- It never reaches a usable state because scope grew (the milestone order protects this).
- It hammers the ATS APIs (one listing fetch per company per run, plus the detail and paging requests it needs; runs are manual or a few times a day).

### Constraints

- TypeScript on Node 24 (native type stripping, no build step), pnpm. Fastify for the small HTTP API. Postgres 16 +
  pgvector in Docker Compose.
- Public repo. Personal data is read from local paths given in a gitignored config; the repo ships an example
  profile and an example company list.
- Inputs from `cv_improver` (read only): `career/profile.md`, `career/evidence-base.md`,
  and `career/jobs/*/posting.md` for evaluation. `career/jobs/target-companies.md` must never be copied into the
  radar repo; the company list lives in the radar's own gitignored `companies.yaml`.
- Costs: zero. Embeddings run locally; the fit explanation is written by Claude Code (his subscription) through MCP,
  so the radar needs no Claude API key.
- Readable code over clever code: this is a learning project and a portfolio piece. Tests for parsers, dedupe and
  ranking; the evaluation script is part of the repo.

### Approaches considered

| | Approach | Trade-off | Decision |
| --- | --- | --- | --- |
| A | Full stack at once: core + pgvector + MCP + React UI | most impressive; about twice the work; first usable version in 6–8 weeks at 8 h/week; high risk of abandoning | not now |
| B | Python core + MCP first, UI later | teaches Python too; tried for two days, syntax slowed every task | dropped 2026-11-21 |
| **C** | **All TypeScript (Node + pgvector + MCP TS SDK), MCP first, UI later** | fastest for him, he can explain every line; no Python | **picked 2026-11-21** |

### Design

#### Data flow

```
companies.yaml ──► fetch (per ATS adapter) ──► normalize ──► upsert postings ──► embed new/changed
                                                                     │
profile.md + evidence-base.md ──► profile facts (chunks) ──► embed   │
                                                                     ▼
                       search / match (hybrid: full-text + vector) ──► match context (posting + top facts)
                                                                     │
                                         CLI · Fastify · MCP server ◄┘
```

#### Sources (ATS adapters)

Each adapter turns one company's public board into a common `Posting` shape. Public endpoints (verify in week 1):

- Greenhouse: `boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true`
- Lever: `api.lever.co/v0/postings/{company}?mode=json`
- Ashby: `api.ashbyhq.com/posting-api/job-board/{name}?includeCompensation=true`

- Recruitee: `{company}.recruitee.com/api/offers/`
- Workable: `apply.workable.com/api/v1/widget/accounts/{subdomain}`

`companies.yaml`: `name`, `ats`, `board` (token/slug), optional `notes`. An example file is committed.
Seed list (~40–60 companies, built locally in milestone 1): companies from his past applications and shortlist,
plus international tech companies with Polish offices or EU-remote roles, and Polish product companies; for each,
find which ATS its careers page uses. A `radar companies check` command reports boards that return nothing or errors.

#### Data model (Postgres)

```
companies(id, name, ats, board, active)                      unique(ats, board)
postings(id, company_id, ats_job_id, title, location, remote, department,
         url, description_text, salary_text, content_hash,
         first_seen_at, last_seen_at, closed_at NULL, published_at NULL,
         location_verdict, location_reason, baseline)
         unique(company_id, ats_job_id)
posting_embeddings(posting_id PK, embedding vector(384), model, content_hash)
profile_facts(id, source_file, heading, text, embedding vector(N))
fetch_runs(id, company_id, started_at, finished_at, status, new_count, changed_count, closed_count, error NULL)
matches(posting_id, profile_version, score, top_fact_ids, created_at)
labels(posting_id PK, label 'fit'|'no', note NULL, created_at)
```

Indexes come from the queries:

- new postings since a time: `postings(first_seen_at)`;
- open postings of a company: `postings(company_id) WHERE closed_at IS NULL`;
- full-text: a generated `tsvector` column with a GIN index;
- vectors: HNSW index on `posting_embeddings.embedding`.
Change detection: `content_hash` of the normalized text; a posting missing from a run gets `closed_at`.

#### Search and matching

- Hybrid search: full-text rank + vector similarity, merged with reciprocal rank fusion (RRF); filters applied in SQL.
- Match: the profile is split into facts (one per evidence entry / profile section); a posting's score is built from
  its similarity to the profile and to the best-matching facts, plus hard filters (location, contract, language).
- Explanation (in Claude Code, not in the radar): the MCP tool `match_context` returns the posting and its top facts
  with ids; Claude Code writes "why it fits / gaps" citing those ids. The tool's description tells it to cite only the
  returned facts (anti-goal above).

#### Evaluation

- Labeled set from `cv_improver/career/jobs/*/posting.md`: postings he applied to are positives; a sample of other
  postings from the same runs are negatives (he can mark a few "not for me" by hand).
- Metrics: recall@10 and MRR. The script prints them so changes to chunking, weights or models can be compared.

#### Interfaces

- CLI: `radar fetch`, `radar search "react typescript remote"`, `radar new --since 2d`, `radar match`, `radar eval`.
- Health (specs/007-radar-health, 2026-12-31): `radar health` shows failing and silent companies, the drops of each
  filter step and the load times. It only reads. The hourly Telegram message has one health line when a company is
  failing or silent. There is no dashboard.
- HTTP (Fastify): `GET /postings?q=&since=&remote=&cursor=`, `GET /postings/{id}`, `GET /matches?since=`.
  Keyset (cursor) pagination, as in `backend/exercises` module 5.
- MCP server (`@modelcontextprotocol/sdk`): tools `search_postings`, `new_matches`, `get_posting`, `match_context`, `label_posting`. Claude Code in `cv_improver`
  adds it in `.mcp.json` (local only) and can then create `career/jobs/<company>-<role>/posting.md` from a result.

#### Milestones (about 8 h each)

1. **Fetch:** repo, Docker Postgres, migrations, 5 adapters, `companies.yaml` (~40–60 companies), `radar fetch`,
   `radar new`. Tests for each adapter with saved JSON samples. Useful alone: "what's new since yesterday".
2. **Search:** local embeddings, pgvector, tsvector, hybrid search with filters, `radar search`, HTTP search endpoint.
3. **Match + eval:** profile facts, scoring, `radar label`, evaluation set and `radar eval` (no LLM in this step).
4. **MCP:** MCP server with five tools, wired into `cv_improver`; Claude Code writes the fit explanations;
   README with a short demo (GIF or transcript).

**Filters after the first real use (2026-11-30).** A review of the first week found PM, sales and Android roles
scored 0.6+ and 645 postings `unclear` because their country was not on any list. Added: `src/enrich/role.ts`
(`roleMismatch(title)`; since migration 0008 stored in its own `role_reason` column, with generated `verdict` and
`verdict_reason` columns combining role and location that every query filters on), a country/region/city list in `location.ts` (remote in a named place that is not Poland is
`drop`), and `radar show <id>`. On Raman's data: 994 open non-drop postings → 99 (65 ok, 34 unclear), none of the
15 `fit` labels dropped. Next from the same review: `radar applied` with repost detection, then more labels and
several target roles.

**Labels round two (2026-12-03).** 72 labels (29 fit, 43 no). The role list gained the words every one of them
was a no for (analytics, business systems, GTM, legal, enablement, trust & safety, incident, infra, platform,
pipelines, observability, distributed systems): open non-drop postings 129 → 96, no fit dropped. Migration 0009
adds `needs text[]` from `src/enrich/needs.ts` (title, or 2+ mentions in the text), shown as a hint only.
precision@10 70% against a 40% base rate.

v2 ideas, not designed here: React UI + dashboard; scheduler; HN source; company discovery; Claude API path for
explanations; Notion read for applications.

**v2: more ATS adapters** (found while building `companies.yaml` on 2026-11-21; SmartRecruiters, Personio and
Teamtailor done 2026-11-29). Many Polish and EU product companies hire through systems the radar could not read, so
they were missing from the list. Same shape as Task 3: one module per ATS with `fetchBoard` + `parse`, a saved
fixture, the shared adapter tests, and an entry in `ADAPTERS`. Each one has a public, unauthenticated endpoint (no
scraping, same rule as LinkedIn), recorded in the README.
- **SmartRecruiters** (done): list + one detail request per posting. Allegro has left it for SAP SuccessFactors.
- **Personio** (done): XML feed, read twice (English and each posting's own language).
- **Teamtailor** (done): JSON Feed at `{host}/jobs.json`; the board is the career site host.
- **BambooHR** (done 2026-12-07): career-site JSON, list + one detail request per posting.
- **Traffit** (done 2026-12-07): public job-posts API, paged by headers. Its `options` hold company-defined
  fields, some of them internal recruiter notes with names: never read or stored.
- **Workday**: dropped 2026-12-07. The career-site JSON answers `curl` but gives HTTP 429 to Node's fetch with any
  User-Agent, which reads as bot protection; working around it is out.
- **eRecruiter**: not done; no public feed URL found.
- `radar companies probe <names...>` (done) tries each name as a board on every ATS and prints `companies.yaml`
  entries, biggest board first.

### Calls made by Claude (correct any of these)

- New repo `~/work/job-radar`, not inside `backend/exercises` or `cv_improver`.
- Local embeddings (transformers.js with a small English model) instead of a paid API, to keep it free and offline;
  the model name is stored per row so it can be swapped.
- (Decided by him: explanations through Claude Code over MCP, no API key.)
- `pg` with plain SQL and `node-pg-migrate` SQL migrations instead of an ORM, so the SQL he practises in
  `backend/exercises` carries over.
- Runs are manual (CLI) in v1; no cron.
- Profile input: a structured `profile.yaml` (gitignored) holds the hard-filter values (locations, contract types,
  languages, time-zone overlap) and points to the fact sources. Facts come from `evidence-base.md` entries and the
  target section of `profile.md` only; pay, residence-permit and other private notes are never chunked or sent to an
  LLM. The repo ships an example `profile.yaml` and example facts.
- Location rules: on-site or hybrid is ok only in Warsaw (he cannot relocate); otherwise remote from Poland or the EU.
  Drop US-only / US time zones and postings that require a language he does not speak (spoken languages come from
  config, today English and Russian). Postings that say nothing (plain "Remote", no time zone) are kept, scored lower
  and marked "unclear".
  Rule-based normalization at ingest; no LLM call there.
- Evaluation: the main set is labels he adds while using it (`radar label <id> fit|no`) on fetched postings, so
  positives and negatives come from the same source. The `cv_improver` posting.md files are an extra set, converted
  to the same plain-text form first; "applied on principle" ones (e.g. Box) are excluded. Metric: precision@10 and
  recall over labeled postings, not over one global list.

### Left to the builder

Package layout, CLI library, exact RRF weights and score formula, chunking of the profile, test framework (Vitest),
how the HTTP and MCP layers share code.

---

# Part 2. Implementation plan

**Goal:** A local TypeScript service that fetches job postings from five ATS public APIs, finds new ones, searches and
ranks them against the candidate's profile, and exposes this to Claude Code through MCP.

**Architecture:** Adapters turn each ATS response into one `Posting` shape; a sync step upserts into Postgres and
detects new/changed/closed postings. Search is hybrid (Postgres full-text + pgvector) merged with RRF. Matching
scores postings against profile facts; Claude Code writes the explanations through an MCP tool.

**Tech Stack:** Node 24 + TypeScript (native type stripping, `tsc --noEmit` for type checks), pnpm, built-in `fetch`,
`pg`, `node-pg-migrate` (plain SQL migrations with up/down), Postgres 16 + pgvector (Docker Compose), transformers.js
(`Xenova/bge-small-en-v1.5`, 384 dims), Fastify, commander (CLI), `yaml`, Vitest, Prettier,
`@modelcontextprotocol/sdk` + zod.

**Layout.** `src/` follows the pipeline: `collect/` (ATS adapters, sync, fetch), `enrich/` (location verdict,
embeddings), `query/` (SQL that reads: search, lists), `match/` (profile facts, scoring, evaluation; Milestone 3),
`app/` (CLI, HTTP API, MCP: parse input, call a function, shape output; no SQL). `db.ts` stays at the top.

**Conventions.** Tests sit next to the code (`src/query/x.ts` → `src/query/x.test.ts`) and run against a separate database
(`TEST_DATABASE_URL`, set by `vitest.config.ts`), each inside `BEGIN … ROLLBACK`. Functions take a `pg.Client` and never
open transactions themselves; the caller does. Types are `type X = { … }`, names `camelCase`, columns `snake_case`.
Migrations are `db/migrations/000N_name.sql`, applied with `pnpm db:migrate up` and `pnpm db:migrate:test`.

**Spec:** Part 1 of this document.

### Global Constraints

- Repo: `~/work/job-radar`, public later. Never commit `companies.yaml`, `profile.yaml`, `.env`, or any file copied from `cv_improver/career/`.
- No scraping of sites without a public API (justjoin.it, LinkedIn, pracuj.pl).
- At most one listing fetch per company per run, plus the detail and paging requests that fetch needs; runs are manual (CLI).
- No LLM calls inside the radar, except the experience check: `radar check`, which Raman starts, or the hourly run
  after `radar check auto on` (2026-12-28). No Claude API key.
- Pay, residence-permit and other private notes are never chunked, stored as facts, or returned by a tool.
- Location verdicts: `ok` for Warsaw (any mode) or remote from Poland/EU; `drop` for on-site/hybrid elsewhere, "US only"/US time zones, or a required language he does not speak; `unclear` when the posting says nothing.
- Plain SQL with `pg`; no ORM.

### Review Focus

1. **One ATS board fails (404, 500, timeout, bad JSON):** the run continues for other companies; the failure is stored in `fetch_runs.error`. Test in Task 6.
2. **A board fetch fails after earlier successes:** its postings must NOT be marked closed; closing happens only after a successful fetch. Test in Task 4.
3. **Same posting with only whitespace/HTML changes:** not reported as "changed" (hash is taken from normalized text). Test in Task 2.
4. **Empty or missing description / location fields:** normalization returns `""`, location verdict is `unclear`, nothing crashes. Tests in Tasks 2 and 5.
5. **A posting that closed and later reappears:** `closed_at` is reset to NULL and it is reported as new again. Test in Task 4.

---

### Milestone 1: Fetch (week 1)

#### Task 1: Repo, database and first migration (done; ported from Python on 2026-11-21)

**Files:**

- `package.json`, `tsconfig.json`, `.prettierrc`, `docker-compose.yml`, `.env.example`, `.gitignore`, `README.md`
- `db/migrations/0001_core.sql` (`-- Up Migration` / `-- Down Migration` sections, run by `node-pg-migrate`)
- `src/db.ts`, `src/db.test.ts`

**Interfaces:**

- Produces: `connect(): Promise<pg.Client>` (reads `DATABASE_URL`).
- Test helper pattern: open a client, `BEGIN` in `beforeEach`, `ROLLBACK` in `afterEach`, so each test leaves no data.
- Tables (0001): `companies`, `postings`, `fetch_runs` with foreign keys, `NOT NULL` on required columns, `''` defaults
  for empty texts, `0` defaults for counters. Indexes: `postings(first_seen_at)`, partial
  `postings(company_id) WHERE closed_at IS NULL`.
- Postgres runs on host port **5433** (5432 is used by `backend/exercises`).

Check: `pnpm db:up && pnpm db:migrate up && pnpm test` → green; `pnpm db:migrate down && pnpm db:migrate up` works.

#### Task 2: Posting shape and text normalization (done; ported)

**Files:** `src/collect/posting.ts`, `src/collect/posting.test.ts`

**Interfaces:**

- `type Posting = { readonly atsJobId: string; title: string; location: string; remote: boolean | null; department: string | null; url: string; descriptionText: string; salaryText: string | null; publishedAt: Date | null }`
- `htmlToText(html: string | null | undefined): string` (strip tags, decode entities, collapse whitespace; empty → `""`)
- `contentHash(p: Posting): string` (sha256 hex of title + location + descriptionText joined with `\n`, `node:crypto`)

Tests: tags and entities stripped; `null` → `""`; whitespace-only HTML changes give equal hashes (Review Focus 3);
a title change gives a different hash.

#### Task 3: Five ATS adapters

**Files:**

- Create: `src/collect/adapters/index.ts`, `greenhouse.ts`, `lever.ts`, `ashby.ts`, `recruitee.ts`, `workable.ts`
- Fixtures (saved 2026-11-21, 3 jobs each): `test/fixtures/<ats>.json`; `HttpError` lives in `src/collect/adapters/http.ts`
- Test: `src/collect/adapters/adapters.test.ts`

**Interfaces:**

- Consumes: `Posting`, `htmlToText` (Task 2).
- Produces per module: `fetchBoard(board: string, fetchFn: typeof fetch): Promise<Posting[]>` and
  `parse(data: unknown): Posting[]`.
- Produces: `ADAPTERS: Record<AtsName, (board: string, fetchFn: typeof fetch) => Promise<Posting[]>>` with
  `type AtsName = 'greenhouse' | 'lever' | 'ashby' | 'recruitee' | 'workable'`, and `class HttpError` thrown on `!res.ok`.
- Endpoints (verified 2026-11-21):
  Greenhouse `https://boards-api.greenhouse.io/v1/boards/{board}/jobs?content=true` (note: `content` is HTML
  escaped twice, `&lt;div&gt;`, so decode before stripping tags);
  Lever `https://api.lever.co/v0/postings/{board}?mode=json` (top level is an array);
  Ashby `https://api.ashbyhq.com/posting-api/job-board/{board}?includeCompensation=true`;
  Recruitee `https://{board}.recruitee.com/api/offers/` (`{ offers: [...] }`);
  Workable `https://apply.workable.com/api/v1/widget/accounts/{board}?details=true` (without `details=true` there is
  no description; note this in the README).

- [ ] **Step 1: Tests** (`it.each` over the five ATS): `parse(fixture)` is non-empty; the first item has non-empty
  `atsJobId`, `title`, `url` starting with `https://`; `descriptionText` contains no `<`.
  `fetchBoard` with a fake `fetch` returning 500 rejects with `HttpError`; with a fake 200 returning the fixture,
  it returns postings.
- [ ] **Step 2:** `pnpm test src/collect/adapters` → FAIL.
- [ ] **Step 3:** Implement `parse` and `fetchBoard` for each (GET, throw `HttpError` on `!res.ok`, `parse(await res.json())`;
  timeout 15 s with `AbortSignal.timeout(15_000)`).
- [ ] **Step 4:** → PASS.
- [ ] **Step 5: Commit** `"feat: Greenhouse, Lever, Ashby, Recruitee, Workable adapters"`.

#### Task 4: Sync with change detection (done)

**Files:** `src/collect/sync.ts`, `src/collect/sync.test.ts`

- `type SyncResult = { new: number; changed: number; closed: number }`
- `syncCompany(db: pg.Client, companyId: number, postings: Posting[], now: Date): Promise<SyncResult>`
  Loads the company's rows into a `Map` by `ats_job_id`. Unknown → INSERT, `first_seen_at = now` (new). Known with a
  different hash → UPDATE (changed). Known, same hash → only `last_seen_at = now`. Known and closed, seen again →
  `closed_at = NULL`, `first_seen_at = now` (new, Review Focus 5). Open rows not in the list →
  `closed_at = now` via `ats_job_id <> ALL($n)` (closed). Called only after a successful fetch.

#### Task 5: Location rules (done)

**Files:** `src/enrich/location.ts`, `src/enrich/location.test.ts`; `syncCompany` stores `location_verdict` and `location_reason`.

- `type LocationVerdict = { verdict: 'ok' | 'drop' | 'unclear'; reason: string }`
- `classifyLocation(location: string, remote: boolean | null, text: string, spokenLanguages = DEFAULT_SPOKEN_LANGUAGES)`
- Ordered rules, first match wins: US location (unless Poland or the EU is also listed) → US only → US time zone
  (abbreviations matched case-sensitively) → `<Language> required` for a language not spoken → ok Warsaw → ok remote
  Poland → ok remote EU → drop on-site/hybrid outside Warsaw → unclear (Poland without remote, no country, no location).
- City names use Unicode lookarounds instead of `\b` (Łódź). Spoken languages come from
  `spokenLanguages` in `profile.yaml` (moved there from `.env` in Task 10).

#### Task 6: Company list and CLI (done)

**Files:** `src/collect/companies.ts`, `src/collect/fetch.ts`, `src/query/new-postings.ts`, `src/app/cli.ts` (each with a test),
`companies.example.yaml`, `db/migrations/0002_baseline.sql`

- `loadCompanies(path)` / `parseCompanies(text): CompanyConfig[]` with
  `type CompanyConfig = { name: string; ats: AtsName; board: string; notes: string | null }`; errors name the entry.
- `runFetch(db, company, fetchFn, now): Promise<FetchOutcome>`: upsert `companies`, fetch, sync inside
  `SAVEPOINT company_sync`, always write one `fetch_runs` row; a failed fetch never closes postings (Review Focus 1, 2).
- Baseline: the first successful fetch of a company stores its postings with `baseline = true`; `radar new` hides
  them, so adding a company does not flood the new list.
- `parseSince('12h' | '2d' | '1w', now)`, `listNewPostings(db, since, includeDropped)` (ok, then unclear, then drop).
- CLI (`pnpm radar …`): `fetch [--companies]` (one transaction per company), `new [--since 1d] [--all]`,
  `companies check`.
- The local `companies.yaml` (gitignored) has 50 companies found by probing board slugs.

**Milestone 1 done when:** `radar fetch` + `radar new` show today's new postings from your real list. (Done
2026-11-22: 50 companies, about 6400 postings.)

---

### Milestone 2: Search (week 2)

#### Task 7: Embeddings for postings

**Files:**

- Create: `src/enrich/embed.ts`, `src/enrich/embed.test.ts`, `db/migrations/0003_vectors.sql`
- Modify: `src/app/cli.ts` (`radar fetch` embeds new and changed postings after sync; `radar embed` embeds what is missing)

**Interfaces:**

- `EMBED_MODEL = 'Xenova/bge-small-en-v1.5'`, `EMBED_DIM = 384`;
  `embedTexts(texts: string[]): Promise<number[][]>` (transformers.js `feature-extraction`, CLS pooling as BGE expects, normalized;
  the model is downloaded once and cached).
- `embedPending(db: pg.Client): Promise<number>`: embeds open postings with no row or an outdated row
  (`content_hash` differs) in `posting_embeddings`, in batches; returns the count.
- Migration 0003: `CREATE EXTENSION vector`; `posting_embeddings(posting_id int pk references postings on delete
  cascade, embedding vector(384), model text, content_hash text)`; HNSW index `USING hnsw (embedding vector_cosine_ops)`.
- Vectors go to `pg` as a string: `JSON.stringify(vector)` gives `[0.1,0.2,…]`, which pgvector accepts.

Tests: 2 texts → 2 vectors of length 384; cosine("React developer", "Frontend engineer React") > cosine("React
developer", "Forklift operator"); `embedPending` returns 0 on a second call and re-embeds a posting whose hash changed.
Embed `title + '\n' + descriptionText.slice(0, 2000)`.
Commit `"feat: local embeddings stored in pgvector"`.

#### Task 8: Hybrid search

**Files:**

- Create: `src/query/search.ts`, `src/query/search.test.ts`, `db/migrations/0004_fulltext.sql`
- Modify: `src/app/cli.ts` (`radar search "<query>" [--since 7d] [--all]`)

**Interfaces:**

- `type SearchFilters = { since?: Date; includeDropped?: boolean }` (closed postings are never returned).
- `search(db, query: string, filters: SearchFilters, limit = 20): Promise<SearchHit[]>` with
  `type SearchHit = { postingId: number; title: string; company: string; location: string; verdict: string; url: string; score: number }`;
  copies of one role (same company and title, one per city) are shown once.
- Migration 0004: `postings.search_tsv` generated from the title (weight A) and the description (weight D), with `/`
  replaced by a space so "React/TypeScript" gives two words; GIN index.
- Ranking: top 50 by `ts_rank` (query words joined with OR, not AND) and top 50 by cosine distance (`<=>`, with the
  BGE query prefix and `hnsw.iterative_scan = strict_order`), merged in TypeScript with RRF `score = Σ 1 / (60 + rank)`.

Tests with 4 seeded postings (fake vectors are fine): the posting containing "Playwright" ranks first for "Playwright";
"frontend" finds a posting that says "React UI engineer" (real embeddings); `drop` hidden by default; closed hidden.
Commit `"feat: hybrid search with RRF"`.

#### Task 9: HTTP API (done)

**Files:** Create `src/app/api.ts`, `src/app/api.test.ts`, `src/app/server.ts` (starts the app); add Fastify.

**Interfaces:**

- `buildApp(db): FastifyInstance` with `GET /postings?q=&since=&includeDropped=&cursor=&limit=` →
  `{ items: [...], nextCursor: string | null }` and `GET /postings/:id` → posting or 404.
  Without `q`: newest first, keyset cursor on `(first_seen_at, id)` encoded base64url. With `q`: search results,
  `nextCursor` null. `limit` default 20, max 100 (400 above, via the route's JSON schema).
  The cursor carries `first_seen_at` as Postgres text (microseconds kept); a bad cursor or `since` → 400.

Tests with `app.inject()`: 25 postings → pages of 20 + 5, no id repeated; unknown id → 404; `limit=101` → 400.
Manual: `pnpm api`, open `http://localhost:3000/postings`.
Commit `"feat: postings API with keyset pagination"`.

---

### Milestone 3: Match and evaluation (week 3)

#### Task 10: Profile facts (done)

**Files:** `src/match/profile.ts`, `src/match/profile.test.ts`, `profile.example.yaml`,
`examples/evidence-base.example.md`, `db/migrations/0005_profile_facts.sql`; modified `src/enrich/location.ts`,
`src/collect/sync.ts`, `src/collect/fetch.ts` (spoken languages passed in from `profile.yaml` instead of `.env`) and
`src/app/cli.ts` (`radar facts`, `radar fetch --profile`).

**Decided while building (2026-11-25):** facts come only from files the candidate points the profile at; for Raman that
is `evidence-base.md` (the `###` entries under Evidence, plus Positioning as one fact). `profile.md` is never read: its
Target section mixes skills with pay, contract and residence notes, and per-bullet filtering would still let personal
notes ("applied ~5 times") through. The private-marker check stays as a backup.

**Interfaces:**

- `profile.yaml`: `version`, `spokenLanguages: string[]`,
  `factSources: [{ path, section?, split: 'h3' | 'whole' }]` (`h3`: each `###` in the file or section is a fact;
  `whole`: the section is one fact). Relative paths are read from the profile's folder, `~` is home.
- `loadProfile(path): Profile`, `loadFacts(profile): { facts: Fact[]; skipped: SkippedFact[] }` with
  `type Fact = { sourceFile; heading; text }`.
- `PRIVATE_MARKERS = ['salary', 'pay', 'pln', 'zus', 'uop', 'residence', 'permit', 'karta']`, matched as whole words,
  case-insensitive, on heading and text. `b2b` is not a marker: "B2B SaaS" is a product type in achievements.
- `storeFacts(db, facts, version)` replaces that version's facts and stores their vectors (with `model`).
- Migration 0005 creates only `profile_facts(id, version, source_file, heading, text, embedding vector(384), model)`;
  `matches` comes with Task 11 and `labels` with Task 12.

Tests on the example files: one fact per `###` in the section, nothing from other sections; the "PLN" entry is
skipped and reported; `whole` gives one fact; "payments" and "B2B SaaS" are not private.
Done on real data: 9 facts stored, 0 skipped, full texts checked by hand.
Note for Task 11: two entries are gaps, not strengths ("Backend: pet projects only", "Microfrontends: brief exposure
only"); similarity to them must not raise a score.

#### Task 11: Scoring (done)

**Files:** `src/match/match.ts`, `src/match/match.test.ts`, `src/query/matches.ts`, `db/migrations/0006_matches.sql`;
modified `src/match/profile.ts` (`target`, `gaps`, fact `kind`), `src/enrich/embed.ts` (`embedQuery`, shared with
search), `src/query/new-postings.ts` and `src/app/cli.ts` (`radar match`, `radar new --sort score`), `src/app/api.ts`
(`GET /matches`).

**Decided while building (2026-11-25), measured on 5,819 real postings** (grouped by title: frontend/full-stack,
backend/infra, other engineering, non-engineering; metric: how often a random frontend posting outscores a random
backend one, 0.5 = coin flip):

| Score | frontend > backend | frontend > other |
| --- | --- | --- |
| mean of the top 3 fact similarities (the first plan) | 0.60 | 0.85 |
| same, each fact's similarity as a z-score over all postings | 0.64 | 0.85 |
| same, gaps left out | 0.62 | 0.85 |
| **similarity to a one-line target role** | **0.74** | **0.92** |
| target + facts, 70/30 and 50/50 | 0.72 / 0.70 | 0.92 / 0.91 |

The facts are long notes about being an engineer, close to almost any engineering posting, so they rank badly and
even make the target worse. Hence:

- `profile.yaml` gets `target` (one line, embedded as a search query) and `gaps` (fact headings that describe what
  the candidate lacks; stored with `kind = 'gap'`, never used as evidence; a heading that matches no fact is an error).
- `matchAll(db, profile, since?)`: score = cosine similarity to the target − `UNCLEAR_PENALTY` (0.02) for `unclear`;
  `drop` is not scored. ×0.8 for unclear was dropped: scores sit in 0.6–0.8, so it would put every unclear posting
  below every ok one. `top_fact_ids` = 3 strengths the posting is unusually close to (similarity minus the fact's
  average over all open postings, in standard deviations): plain closeness picked the same fact for 1,018 of 1,019
  postings. `storeFacts` deletes the version's matches, since they point at the old fact ids.
- `listMatches(db, { version?, since?, limit })` (latest scored version by default), one row per company + title.
- `matches(posting_id, profile_version, score, top_fact_ids, created_at)`; `labels` comes with Task 12.

Known weak spots for Task 12 to measure: backend roles that mention Node.js and TypeScript rank high (Attio
[Backend] is #3) because the target names Node.js; at the top of the list the evidence is still mostly the same
three facts. With 7 strengths, Task 13 may simply give Claude all of them.

#### Task 12: Labels and evaluation (done in code; labels pending)

**Files:** `src/match/evaluate.ts`, `src/match/evaluate.test.ts`, `db/migrations/0007_labels.sql`; modified
`src/app/cli.ts` (`radar label <id> fit|no [--note]`, `radar eval [--k 10]`).

**Interfaces:**

- `labels(posting_id int pk references postings, label text check (label in ('fit', 'no')), note text null,
  created_at timestamptz)`; `setLabel` replaces an earlier label.
- `precisionAtK(rankedIds, labels, k = 10)`: share of `fit` among the top-k labeled postings (unlabeled are skipped).
- `recallOfFits(rankedIds, labels, k = 10)`: fits in the top k / all fits; 0 when there are no fits.
- `evaluate(db, version, k)`: ranks the labeled postings by their score for that version and returns precision,
  recall, the base rate (share of fits among scored labels: what a random order gives) and how many labels have no
  score (closed, drop, or not matched yet).

**Decided while building (2026-11-25):** `import-postings` is dropped. The `career/jobs/*/posting.md` headers hold pay
and desired-salary notes that would end up in posting text (and could leave through MCP `get_posting`), more than
half of those companies are already fetched (duplicates), and imported postings would be hidden from search and so
never scored. v2 idea: look the applied roles up among fetched postings by company + title and suggest them as `fit`,
without copying any text. Labels come from a mix of the top of `radar match` and a random sample further down, so
the evaluation is not limited to what the ranking already puts first.

Tests: precision counts only labeled; recall with no fits is 0, not an error; a perfect ranking gives 1; unscored
labels are reported apart. Manual: label about 30 postings, run `radar eval`, put the numbers in the README.

---

### Milestone 4: MCP (week 4)

#### Task 13: MCP server and wiring into cv_improver (done in code; demo pending)

**Files:** `src/app/mcp.ts` (`buildMcpServer(db, profile)`), `src/app/mcp-server.ts` (stdio, `pnpm mcp`),
`src/app/mcp.test.ts`, `examples/mcp.json`; `matchContext` and `newOnly` in `src/query/matches.ts`; README sections on
matching, evaluation, MCP and privacy; `@modelcontextprotocol/sdk` 1.32.2 and `zod` 4.6.7.

**Tools:** `search_postings({ query, sinceDays = 14, includeDropped, limit })`, `new_matches({ sinceDays = 2, limit })`
(scores the window first, leaves out drop and baseline), `get_posting({ postingId })`,
`match_context({ postingId })` → `{ posting, strengths, gaps }` (the stored top strengths and every gap; the
description says to cite fact ids, say "no evidence", and mention a gap only when the posting asks for that area),
`label_posting({ postingId, label, note? })`. An unknown or unscored posting is a tool error (`isError: true`) with
the reason, not a crash. Tool logic reuses the query functions; tests drive a real MCP client over
`InMemoryTransport`, and a stdio run from another folder was checked on real data.

**Wiring (decided 2026-11-25):** `claude mcp add radar -- node --env-file=<repo>/.env <repo>/src/app/mcp-server.ts`,
run in `cv_improver`, stores the server in his local Claude Code config, so nothing is written into the
`cv_improver` repo. Manual: ask "what's new for me in the last 2 days?", then "explain the fit for posting N", and
put a short transcript in the README.

**Done when:** in `cv_improver`, Claude Code lists new matching postings and explains a fit citing fact ids, and the
README tells the story with real evaluation numbers.
