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
- **New to Python.** Knows the backend concepts; needs the Python way of doing them (packaging with uv, typing,
  dataclasses, pytest, psycopg, FastAPI).
- Talk to him in Russian. Code, commit messages, README and docs in English.
- He's under interview pressure (Box, Dropbox in progress). Be direct and factual; point out weak spots plainly;
  no cheerleading.

### Why this project exists (two goals, both required)

1. **Learning.** Python, FastAPI, embeddings and vector search (pgvector), hybrid search, RAG-style context building,
   and MCP, on a real problem rather than tutorials. Python matters for his job search: Dropbox's backend is Python
   and Go, and "no Python in production" is a gap he has to admit in interviews.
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
  After a task: review his diff (correctness, Python idioms, tests), then he commits.
- Explain Python by comparing with what he knows (TypeScript, Node, Prisma, NestJS) when that helps.
- Keep the interview angle: after each milestone, help him write 2–3 sentences he could say about it in an
  interview (what he built, one trade-off, one number).
- Time budget: about 8 hours a week next to interview prep. If a week is lost to interviews, the plan just shifts.
  Protect scope: anything not in the plan goes to the "v2 ideas" list, not into the current milestone.

### Hard rules

- Never commit personal data: `companies.yaml`, `profile.yaml`, `.env`, or anything from `~/work/cv_improver/career/`
  (profile, evidence base, postings, target-companies list). The repo ships example files only.
- Pay, residence-permit and other private notes from his profile are never turned into facts or returned by a tool.
- No scraping of sites without a public API (LinkedIn, justjoin.it, pracuj.pl). No LinkedIn automation of any kind.
- No LLM calls inside the radar and no Claude API key: explanations are written by Claude Code through MCP.
- Commits: explicit `git add <paths>`, never `git add -A`; don't push unless he asks.

### Where things are

- New repo (to create in Task 1): `~/work/job-radar`.
- His data (read only, local): `~/work/cv_improver/career/profile.md`, `career/evidence-base.md`,
  `career/jobs/*/posting.md` (about 30 past applications).
- His backend practice repo (for comparisons and reused ideas): `~/work/backend/exercises`.

Part 1 is the agreed design (the "what" and "why"). Part 2 is the step-by-step plan (the "how").

---

# Part 1. Design

Approved by Raman on 2026-11-19.

### Intent

A small service that finds new job postings straight from companies' hiring systems (Greenhouse, Lever, Ashby, Recruitee, Workable),
hours or days before they reach LinkedIn and job boards, ranks them against the candidate's own profile, and
explains each match with facts from that profile. Claude Code (in the `cv_improver` workspace) uses it through MCP.

Why: two goals at once.

1. **Learn** Python, FastAPI, embeddings and vector search, RAG and MCP on a real problem, not a tutorial.
   Python also closes a gap that came up at Dropbox (backend in Python/Go, none in his production history).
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
- It hammers the ATS APIs (fetch at most once per company per run; runs are manual or a few times a day).

### Constraints

- Python 3.12+, managed with `uv`. FastAPI for the small HTTP API. Postgres 16 + pgvector in Docker Compose.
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
| A | Full stack at once: Python + FastAPI + pgvector + MCP + React UI | most impressive; about twice the work; first usable version in 6–8 weeks at 8 h/week; high risk of abandoning | not now |
| **B** | **Python core + MCP first, UI later** | useful after week 1; teaches the new things (Python, vectors, RAG, MCP); UI is his strength and can be added fast in v2 | **picked by the candidate** |
| C | All TypeScript (Node + pgvector + MCP TS SDK) | fastest for him; does not close the Python gap that came up at Dropbox | rejected |

### Design

#### Data flow

```
companies.yaml ──► fetch (per ATS adapter) ──► normalize ──► upsert postings ──► embed new/changed
                                                                     │
profile.md + evidence-base.md ──► profile facts (chunks) ──► embed   │
                                                                     ▼
                       search / match (hybrid: full-text + vector) ──► match context (posting + top facts)
                                                                     │
                                         CLI · FastAPI · MCP server ◄┘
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
         first_seen_at, last_seen_at, closed_at NULL, published_at NULL)
         unique(company_id, ats_job_id)
posting_embeddings(posting_id PK, embedding vector(N), model)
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
- FastAPI: `GET /postings?q=&since=&remote=&cursor=`, `GET /postings/{id}`, `GET /matches?since=`.
  Keyset (cursor) pagination, as in `backend/exercises` module 5.
- MCP server (Python MCP SDK): tools `search_postings`, `new_matches`, `get_posting`, `match_context`, `label_posting`. Claude Code in `cv_improver`
  adds it in `.mcp.json` (local only) and can then create `career/jobs/<company>-<role>/posting.md` from a result.

#### Milestones (about 8 h each)

1. **Fetch:** repo, Docker Postgres, migrations, 5 adapters, `companies.yaml` (~40–60 companies), `radar fetch`,
   `radar new`. Tests for each adapter with saved JSON samples. Useful alone: "what's new since yesterday".
2. **Search:** local embeddings, pgvector, tsvector, hybrid search with filters, `radar search`, FastAPI search endpoint.
3. **Match + eval:** profile facts, scoring, `radar label`, evaluation set and `radar eval` (no LLM in this step).
4. **MCP:** MCP server with five tools, wired into `cv_improver`; Claude Code writes the fit explanations;
   README with a short demo (GIF or transcript).

v2 ideas, not designed here: React UI + dashboard; scheduler; HN source; company discovery; Claude API path for
explanations; Notion read for applications.

### Calls made by Claude (correct any of these)

- New repo `~/work/job-radar`, not inside `backend/exercises` or `cv_improver`.
- Local embeddings (e.g. `fastembed` with a small English model) instead of a paid API, to keep it free and offline;
  the model name is stored per row so it can be swapped.
- (Decided by him: explanations through Claude Code over MCP, no API key.)
- psycopg 3 with plain SQL and Alembic migrations instead of an ORM, so the SQL he practises in `backend/exercises`
  carries over. (SQLAlchemy is fine too if he prefers.)
- Runs are manual (CLI) in v1; no cron.
- Profile input: a structured `profile.yaml` (gitignored) holds the hard-filter values (locations, contract types,
  languages, time-zone overlap) and points to the fact sources. Facts come from `evidence-base.md` entries and the
  target section of `profile.md` only; pay, residence-permit and other private notes are never chunked or sent to an
  LLM. The repo ships an example `profile.yaml` and example facts.
- Location rules: drop postings that are on-site/hybrid outside Poland, "US only" / US time zones, or require Polish or
  German; postings that say nothing (plain "Remote", no time zone) are kept, scored lower and marked "unclear".
  Rule-based normalization at ingest; no LLM call there.
- Evaluation: the main set is labels he adds while using it (`radar label <id> fit|no`) on fetched postings, so
  positives and negatives come from the same source. The `cv_improver` posting.md files are an extra set, converted
  to the same plain-text form first; "applied on principle" ones (e.g. Box) are excluded. Metric: precision@10 and
  recall over labeled postings, not over one global list.

### Left to the builder

Package layout, CLI library, exact RRF weights and score formula, chunking of the profile, test framework (pytest),
how the HTTP and MCP layers share code.

---

# Part 2. Implementation plan

**Goal:** A local Python service that fetches job postings from five ATS public APIs, finds new ones, searches and
ranks them against the candidate's profile, and exposes this to Claude Code through MCP.

**Architecture:** Adapters turn each ATS response into one `Posting` shape; a sync step upserts into Postgres and
detects new/changed/closed postings. Search is hybrid (Postgres full-text + pgvector) merged with RRF. Matching
scores postings against profile facts; Claude Code writes the explanations through an MCP tool.

**Tech Stack:** Python 3.12, uv, httpx, psycopg 3, Alembic (plain SQL migrations), Postgres 16 + pgvector
(Docker Compose), fastembed (`BAAI/bge-small-en-v1.5`, 384 dims), FastAPI, Typer (CLI), PyYAML, pytest, MCP Python SDK
(`mcp`, FastMCP).

**Spec:** Part 1 of this document.

### Global Constraints

- Repo: `~/work/job-radar`, public later. Never commit `companies.yaml`, `profile.yaml`, `.env`, or any file copied from `cv_improver/career/`.
- No scraping of sites without a public API (justjoin.it, LinkedIn, pracuj.pl).
- At most one request per company per run; runs are manual (CLI).
- No LLM calls inside the radar; no Claude API key.
- Pay, residence-permit and other private notes are never chunked, stored as facts, or returned by a tool.
- Location verdicts: `drop` for on-site/hybrid outside Poland, "US only"/US time zones, required Polish or German; `unclear` when the posting says nothing; `ok` otherwise.
- Plain SQL with psycopg 3; no ORM.

### Review Focus

1. **One ATS board fails (404, 500, timeout, bad JSON):** the run continues for other companies; the failure is stored in `fetch_runs.error`. Test in Task 6.
2. **A board fetch fails after earlier successes:** its postings must NOT be marked closed; closing happens only after a successful fetch. Test in Task 4.
3. **Same posting with only whitespace/HTML changes:** not reported as "changed" (hash is taken from normalized text). Test in Task 2.
4. **Empty or missing description / location fields:** normalization returns `""`, location verdict is `unclear`, nothing crashes. Tests in Tasks 2 and 5.
5. **A posting that closed and later reappears:** `closed_at` is reset to NULL and it is reported as new again. Test in Task 4.

---

### Milestone 1: Fetch (week 1)

#### Task 1: Repo, database and first migration

**Files:**

- Create: `pyproject.toml` (via `uv init --package job-radar`), `docker-compose.yml`, `.env.example`, `.gitignore`, `README.md`
- Create: `alembic.ini`, `migrations/env.py`, `migrations/versions/0001_core.py`
- Create: `src/job_radar/db.py`
- Test: `tests/conftest.py`, `tests/test_db.py`

**Interfaces:**

- Produces: `connect() -> psycopg.Connection` (reads `DATABASE_URL`); pytest fixture `conn` that runs each test in a transaction and rolls it back.
- Tables (0001): `companies(id serial pk, name text, ats text, board text, active bool default true, unique(ats, board))`;
  `postings(id serial pk, company_id int fk, ats_job_id text, title text, location text, remote bool null, department text null, url text, description_text text, salary_text text null, content_hash text, location_verdict text, location_reason text, first_seen_at timestamptz, last_seen_at timestamptz, closed_at timestamptz null, published_at timestamptz null, unique(company_id, ats_job_id))`;
  `fetch_runs(id serial pk, company_id int fk, started_at, finished_at null, status text, new_count int, changed_count int, closed_count int, error text null)`.
  Indexes: `postings(first_seen_at)`, partial `postings(company_id) WHERE closed_at IS NULL`.

- [ ] **Step 1:** `docker-compose.yml` with image `pgvector/pgvector:pg16`, port 5432, a named volume. `.gitignore` includes `.env`, `companies.yaml`, `profile.yaml`, `.venv/`. Copy this whole document into `docs/BRIEF.md` of the new repo.
- [ ] **Step 2: Write the failing test** `test_tables_exist`: query `information_schema.tables`; assert `{"companies", "postings", "fetch_runs"}` is a subset.
- [ ] **Step 3:** Run `uv run pytest tests/test_db.py -v` → FAIL (tables missing).
- [ ] **Step 4:** Write migration `0001_core.py` with `op.execute(<SQL>)`; `uv run alembic upgrade head`.
- [ ] **Step 5:** Run the test → PASS. Also `uv run alembic downgrade base && uv run alembic upgrade head` works.
- [ ] **Step 6: Commit** `git add` the files above; `git commit -m "chore: repo, Postgres in Docker, core tables"`.

#### Task 2: Posting shape and text normalization

**Files:**

- Create: `src/job_radar/posting.py`
- Test: `tests/test_posting.py`

**Interfaces:**

- Produces: `@dataclass(frozen=True) class Posting: ats_job_id: str; title: str; location: str; remote: bool | None; department: str | None; url: str; description_text: str; salary_text: str | None; published_at: datetime | None`
- Produces: `html_to_text(html: str | None) -> str` (strip tags, unescape entities, collapse whitespace; `None` → `""`)
- Produces: `content_hash(p: Posting) -> str` (sha256 hex of title + location + description_text)

- [ ] **Step 1: Write failing tests:**
  `test_html_to_text_strips_tags_and_entities` (`"<p>React &amp; TS</p>"` → `"React & TS"`);
  `test_html_to_text_none_is_empty` (`None` → `""`);
  `test_hash_ignores_whitespace_only_changes` (two postings whose HTML differs only in spaces/newlines, after `html_to_text`, have equal hashes);
  `test_hash_changes_when_title_changes`.
- [ ] **Step 2:** Run `uv run pytest tests/test_posting.py -v` → FAIL.
- [ ] **Step 3:** Implement the three items in `posting.py` (stdlib `html.parser` or `html.unescape` + regex; no new dependency).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `"feat: Posting shape, html_to_text, content_hash"`.

#### Task 3: Five ATS adapters

**Files:**

- Create: `src/job_radar/adapters/__init__.py`, `greenhouse.py`, `lever.py`, `ashby.py`, `recruitee.py`, `workable.py`
- Create: `tests/fixtures/<ats>.json` (one real response per ATS, saved by hand with curl, trimmed to 2–3 jobs)
- Test: `tests/test_adapters.py`

**Interfaces:**

- Consumes: `Posting`, `html_to_text` (Task 2).
- Produces: each module `fetch(board: str, client: httpx.Client) -> list[Posting]` and `parse(data: dict | list) -> list[Posting]`.
- Produces: `ADAPTERS: dict[str, Callable[[str, httpx.Client], list[Posting]]]` with keys `"greenhouse" | "lever" | "ashby" | "recruitee" | "workable"`.
- Endpoints (verify each with curl first; if one changed, update the URL and note it in the README):
  Greenhouse `https://boards-api.greenhouse.io/v1/boards/{board}/jobs?content=true`;
  Lever `https://api.lever.co/v0/postings/{board}?mode=json`;
  Ashby `https://api.ashbyhq.com/posting-api/job-board/{board}?includeCompensation=true`;
  Recruitee `https://{board}.recruitee.com/api/offers/`;
  Workable `https://apply.workable.com/api/v1/widget/accounts/{board}`.

- [ ] **Step 1:** Save one fixture per ATS (pick any public company per ATS).
- [ ] **Step 2: Write failing tests**, one per ATS, `test_<ats>_parse_fixture`: `parse(json.load(fixture))` returns a non-empty list; first item has non-empty `ats_job_id`, `title`, `url` starting with `https://`; `description_text` contains no `<`.
  Plus `test_fetch_raises_on_http_error`: with `httpx.MockTransport` returning 500, `fetch` raises `httpx.HTTPStatusError`.
- [ ] **Step 3:** Run → FAIL.
- [ ] **Step 4:** Implement `parse` and `fetch` for each (fetch = GET, `raise_for_status()`, `parse(resp.json())`; timeout 15 s set on the client).
- [ ] **Step 5:** Run → PASS.
- [ ] **Step 6: Commit** `"feat: Greenhouse, Lever, Ashby, Recruitee, Workable adapters"`.

#### Task 4: Sync with change detection

**Files:**

- Create: `src/job_radar/sync.py`
- Test: `tests/test_sync.py`

**Interfaces:**

- Consumes: `Posting`, `content_hash`, `classify_location` (Task 5; until then store verdict `"unclear"`).
- Produces: `@dataclass class SyncResult: new: int; changed: int; closed: int`
- Produces: `sync_company(conn, company_id: int, postings: list[Posting], now: datetime) -> SyncResult`
  Rules: unknown `ats_job_id` → insert, `first_seen_at = now` (new). Known with different hash → update fields + hash (changed). Known, same hash → only `last_seen_at = now`. Known and closed, seen again → `closed_at = NULL`, `first_seen_at = now` (counts as new). Open postings of this company not in the list → `closed_at = now` (closed). Called only after a successful fetch.

- [ ] **Step 1: Write failing tests** (use the `conn` fixture and a seeded company):
  `test_first_sync_inserts_all_as_new` (2 postings → `SyncResult(2, 0, 0)`);
  `test_resync_same_data_changes_nothing` → `SyncResult(0, 0, 0)`, `last_seen_at` updated;
  `test_changed_description_counts_as_changed` → `(0, 1, 0)`;
  `test_missing_posting_is_closed` → `(0, 0, 1)`, its `closed_at` is set;
  `test_reappearing_posting_is_new_again` → `(1, 0, 0)`, `closed_at` is NULL (Review Focus 5).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement `sync_company` with `INSERT ... ON CONFLICT (company_id, ats_job_id) DO UPDATE` plus one `UPDATE ... WHERE company_id = %s AND closed_at IS NULL AND ats_job_id <> ALL(%s)` for closing. One transaction.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `"feat: sync postings with new/changed/closed detection"`.

#### Task 5: Location rules

**Files:**

- Create: `src/job_radar/location.py`
- Modify: `src/job_radar/sync.py` (store verdict and reason)
- Test: `tests/test_location.py`

**Interfaces:**

- Produces: `@dataclass(frozen=True) class LocationVerdict: verdict: Literal["ok", "drop", "unclear"]; reason: str`
- Produces: `classify_location(location: str, remote: bool | None, text: str) -> LocationVerdict`

- [ ] **Step 1: Write a failing table-driven test** `test_classify_location` with at least these rows:
  `("Warsaw, Poland", None, "")` → ok; `("Remote - Poland", True, "")` → ok; `("Remote, EU", True, "")` → ok;
  `("Remote", True, "")` → unclear; `("", None, "")` → unclear (Review Focus 4);
  `("Remote - US", True, "")` → drop; `("Remote", True, "must be based in the US")` → drop;
  `("Berlin (Hybrid)", False, "")` → drop; `("Remote, EU", True, "fluent Polish required")` → drop;
  `("Remote, EU", True, "German C1 required")` → drop; `("Remote", True, "PST hours")` → drop.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement with lowercase keyword lists (module-level constants); first matching `drop` rule wins, then `ok`, else `unclear`. Reason names the rule that matched.
- [ ] **Step 4:** Call it in `sync_company` for inserted/changed rows. Run all tests → PASS.
- [ ] **Step 5: Commit** `"feat: rule-based location verdicts"`.

#### Task 6: Company list and CLI (fetch, new, companies check)

**Files:**

- Create: `src/job_radar/companies.py`, `src/job_radar/cli.py`, `companies.example.yaml`
- Modify: `pyproject.toml` (`[project.scripts] radar = "job_radar.cli:app"`)
- Test: `tests/test_companies.py`, `tests/test_cli_fetch.py`

**Interfaces:**

- Consumes: `ADAPTERS`, `sync_company`.
- Produces: `load_companies(path: Path) -> list[CompanyConfig]` where `CompanyConfig(name: str, ats: str, board: str, notes: str | None)`; raises `ValueError` naming the entry for an unknown `ats` or missing `board`.
- Produces: `run_fetch(conn, companies: list[CompanyConfig], client: httpx.Client, now: datetime) -> list[FetchOutcome]` with `FetchOutcome(company: str, ok: bool, result: SyncResult | None, error: str | None)`. Upserts `companies`, writes one `fetch_runs` row per company.
- CLI: `radar fetch [--companies companies.yaml]` prints one line per company and totals; `radar new --since 2d [--all]` lists postings with `first_seen_at` in the window, hiding `drop` unless `--all`; `radar companies check` fetches each board and prints count or error.

- [ ] **Step 1: Write failing tests:**
  `test_load_companies_rejects_unknown_ats`;
  `test_run_fetch_continues_after_one_board_fails` (MockTransport: board A → 500, board B → fixture JSON): outcomes `[ok=False, ok=True]`, `fetch_runs` has 2 rows, A's row has `error` set (Review Focus 1);
  `test_failed_fetch_does_not_close_postings`: sync board A once with data, then a failing run; A's postings still have `closed_at IS NULL` (Review Focus 2).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement `companies.py`, `run_fetch` (catch `httpx.HTTPError` and `ValueError` per company; never call `sync_company` on failure), and the Typer commands.
- [ ] **Step 4:** Run → PASS. Manual check: build your local `companies.yaml` (~40–60 companies: past applications, shortlist, international tech hiring in PL/EU, Polish product companies), run `radar companies check`, fix wrong boards, then `radar fetch` twice and `radar new --since 1d`.
- [ ] **Step 5: Commit** (not `companies.yaml`) `"feat: company list, radar fetch/new/companies check"`.

**Milestone 1 done when:** `radar fetch` + `radar new` show today's new postings from your real list.

---

### Milestone 2: Search (week 2)

#### Task 7: Embeddings for postings

**Files:**

- Create: `src/job_radar/embed.py`, `migrations/versions/0002_vectors.py`
- Modify: `src/job_radar/cli.py` (`radar fetch` embeds new/changed postings after sync)
- Test: `tests/test_embed.py`

**Interfaces:**

- Produces: `EMBED_MODEL = "BAAI/bge-small-en-v1.5"`, `EMBED_DIM = 384`; `embed_texts(texts: list[str]) -> list[list[float]]`.
- Produces: `embed_pending(conn) -> int` (embeds open postings with no row or an outdated row in `posting_embeddings`; returns count).
- Table (0002): `CREATE EXTENSION vector`; `posting_embeddings(posting_id int pk fk, embedding vector(384), model text, content_hash text)`; HNSW index `USING hnsw (embedding vector_cosine_ops)`.

- [ ] **Step 1: Write failing tests:** `test_embed_texts_shape` (2 texts → 2 vectors of length 384); `test_similar_texts_are_closer` (cosine("React developer", "Frontend engineer React") > cosine("React developer", "Forklift operator")); `test_embed_pending_skips_up_to_date_rows` (second call returns 0).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement (embed `title + "\n" + description_text[:2000]`; store `content_hash` to detect outdated rows). **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `"feat: local embeddings stored in pgvector"`.

#### Task 8: Hybrid search

**Files:**

- Create: `src/job_radar/search.py`, `migrations/versions/0003_fulltext.py`
- Modify: `src/job_radar/cli.py` (`radar search "<query>" [--since 7d] [--all]`)
- Test: `tests/test_search.py`

**Interfaces:**

- Produces: `@dataclass class SearchFilters: since: datetime | None = None; include_dropped: bool = False; only_open: bool = True`
- Produces: `search(conn, query: str, filters: SearchFilters, limit: int = 20) -> list[SearchHit]` with `SearchHit(posting_id: int, title: str, company: str, location: str, verdict: str, score: float)`.
- Migration 0003: `postings.search_tsv tsvector GENERATED ALWAYS AS (to_tsvector('english', title || ' ' || coalesce(description_text, ''))) STORED` + GIN index.
- Ranking: take top 50 by `ts_rank` and top 50 by cosine distance, merge with RRF `score = Σ 1 / (60 + rank)`.

- [ ] **Step 1: Write failing tests** with 4 seeded postings: `test_keyword_match_ranks_first` (query "Playwright" → the posting containing "Playwright" is first); `test_semantic_match_without_keyword` (query "frontend" finds a posting that says "React UI engineer"); `test_dropped_hidden_by_default`; `test_closed_hidden`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement (two SQL queries + merge in Python). **Step 4:** PASS.
- [ ] **Step 5: Commit** `"feat: hybrid search with RRF"`.

#### Task 9: HTTP API

**Files:**

- Create: `src/job_radar/api.py`
- Test: `tests/test_api.py`

**Interfaces:**

- Consumes: `search`, `SearchFilters`.
- Produces: FastAPI `app` with `GET /postings?q=&since=&include_dropped=&cursor=&limit=` → `{items: [...], nextCursor: str | null}` and `GET /postings/{id}` → posting or 404.
  Without `q`: newest first, keyset cursor on `(first_seen_at, id)` encoded base64. With `q`: search results, no cursor (`nextCursor` null). `limit` default 20, max 100 (422 above).

- [ ] **Step 1: Write failing tests** (FastAPI `TestClient`): `test_list_paginates_without_duplicates` (25 postings, two pages of 20 + 5, no id repeated); `test_get_unknown_posting_404`; `test_limit_over_100_is_422`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS; manual: `uv run fastapi dev src/job_radar/api.py`, open `/docs`.
- [ ] **Step 5: Commit** `"feat: FastAPI postings endpoints with keyset pagination"`.

---

### Milestone 3: Match and evaluation (week 3)

#### Task 10: Profile facts

**Files:**

- Create: `src/job_radar/profile.py`, `profile.example.yaml`, `examples/evidence-base.example.md`, `migrations/versions/0004_profile.py`
- Test: `tests/test_profile.py`

**Interfaces:**

- `profile.yaml` keys: `version: str`, `fact_sources: [{path: str, split: "h3" | "section", section: str | null}]`, `filters: {locations_ok: [str], languages_required_drop: [str]}`.
- Produces: `load_facts(profile_path: Path) -> list[Fact]` with `Fact(source_file: str, heading: str, text: str)`; `h3` splits a markdown file by `###` headings; `section` takes one `##` section by name.
- Produces: `PRIVATE_MARKERS = ("salary", "pay", "pln", "residence", "permit", "karta", "uop", "b2b")`; a fact whose heading or text contains a marker (case-insensitive) is skipped and counted.
- Produces: `store_facts(conn, facts: list[Fact], version: str) -> int` (replaces facts of that version, embeds them).
- Table (0004): `profile_facts(id serial pk, version text, source_file text, heading text, text text, embedding vector(384))`; `matches(posting_id int, profile_version text, score float, top_fact_ids int[], created_at timestamptz, primary key(posting_id, profile_version))`; `labels(posting_id int pk, label text check (label in ('fit','no')), note text null, created_at timestamptz)`.

- [ ] **Step 1: Write failing tests** on the example files: `test_h3_split_gives_one_fact_per_heading`; `test_private_facts_are_skipped` (a fact mentioning "PLN" is not returned); `test_section_split_takes_one_section`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. Manual: point your local `profile.yaml` at `cv_improver/career/evidence-base.md` (h3) and the target section of `profile.md`; run `radar facts` (add the command) and read the list: nothing private.
- [ ] **Step 5: Commit** `"feat: profile facts with private-data guard"`.

#### Task 11: Scoring

**Files:**

- Create: `src/job_radar/match.py`
- Modify: `src/job_radar/cli.py` (`radar match [--since 7d]`)
- Test: `tests/test_match.py`

**Interfaces:**

- Produces: `score_posting(posting_vec: list[float], fact_vecs: list[list[float]], verdict: str) -> tuple[float, list[int]]` returning the score and the indexes of the top 3 facts.
  Score: mean of the top 3 cosine similarities; × 0.8 when verdict is `unclear`; `drop` → 0.0.
- Produces: `match_all(conn, version: str, since: datetime | None) -> int` (writes `matches`, returns count).

- Produces (in `api.py`): `GET /matches?since=&limit=` → `{items: [{posting_id, title, company, score, verdict}], nextCursor: null}`, sorted by score, `drop` excluded.

- [ ] **Step 1: Write failing tests:** `test_drop_scores_zero`; `test_unclear_scores_lower_than_ok_for_same_vectors`; `test_top_facts_are_the_closest_three`; `test_matches_endpoint_sorted_by_score` (in `tests/test_api.py`).
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS; manual: `radar match`, then `radar new --since 2d` sorted by score (add `--sort score`).
- [ ] **Step 5: Commit** `"feat: score postings against profile facts"`.

#### Task 12: Labels and evaluation

**Files:**

- Create: `src/job_radar/evaluate.py`
- Modify: `src/job_radar/cli.py` (`radar label <posting_id> fit|no [--note]`, `radar eval`, `radar import-postings <dir>`)
- Test: `tests/test_evaluate.py`

**Interfaces:**

- Produces: `precision_at_k(ranked_ids: list[int], labels: dict[int, str], k: int = 10) -> float` (share of `fit` among the top-k labeled postings; unlabeled are skipped).
- Produces: `recall_of_fits(ranked_ids: list[int], labels: dict[int, str], k: int = 10) -> float` (fits found in top-k / all fits).
- `import-postings <dir>`: reads `*/posting.md` into `postings` under a company named `"imported"` with `ats="manual"`, converted with `html_to_text`; marks them `fit`, except folders listed in `--exclude` (e.g. `box-metadata-experiences`). Never copies files into the repo.

- [ ] **Step 1: Write failing tests:** `test_precision_counts_only_labeled`; `test_recall_when_no_fits_is_zero_not_error`; `test_perfect_ranking_gives_one`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS; manual: label ~20 real postings, run `radar eval`, note the numbers in the README.
- [ ] **Step 5: Commit** `"feat: labels and ranking evaluation"`.

---

### Milestone 4: MCP (week 4)

#### Task 13: MCP server and wiring into cv_improver

**Files:**

- Create: `src/job_radar/mcp_server.py`, `examples/mcp.json`
- Modify: `README.md` (setup, commands, demo, evaluation numbers, privacy note)
- Test: `tests/test_mcp_tools.py`

**Interfaces:**

- Consumes: `search`, `SearchFilters`, the `matches` / `profile_facts` / `labels` tables.
- Produces: FastMCP server `radar` with tools:
  `search_postings(query: str, since_days: int = 14, include_dropped: bool = False) -> list[dict]`;
  `new_matches(since_days: int = 2, limit: int = 20) -> list[dict]` (sorted by score, verdict not `drop`);
  `get_posting(posting_id: int) -> dict` (full text, url, company, verdict);
  `match_context(posting_id: int) -> dict` → `{posting: {...}, facts: [{id, heading, text}]}` (top facts from `matches`); its description says: "Explain fit using only these facts; cite fact ids; say 'no evidence' when a requirement has no fact.";
  `label_posting(posting_id: int, label: Literal["fit", "no"], note: str | None = None) -> dict`.
  Unknown `posting_id` → tool error with a clear message, not a crash.

- [ ] **Step 1: Write failing tests** calling the tool functions directly: `test_new_matches_excludes_dropped`; `test_match_context_returns_only_stored_top_facts`; `test_unknown_posting_gives_clear_error`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Manual: add the server to `cv_improver/.mcp.json` locally (do not commit it there unless he decides to), restart Claude Code, ask "what's new for me in the last 2 days?", then "explain the fit for posting N". Record a short demo (GIF or transcript) for the README.
- [ ] **Step 6: Commit** `"feat: MCP server with search, new matches, match context and labels"`.

**Done when:** in `cv_improver`, Claude Code lists new matching postings and explains a fit citing fact ids, and the README tells the story with real evaluation numbers.
