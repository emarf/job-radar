# Job Radar

Postings reach LinkedIn and job boards late. Job Radar reads them straight from the public job-board APIs of
company hiring systems (Greenhouse, Lever, Ashby, Recruitee, Workable), keeps them in Postgres, and tells you
what is new, what changed and what closed. Each posting gets a location verdict (`ok` / `unclear` / `drop`)
from simple rules, and you can search them by keywords and by meaning (hybrid search: Postgres full-text +
pgvector, merged with reciprocal rank fusion). Embeddings are computed locally; nothing is sent to an LLM.

Work in progress: matching against a candidate profile, evaluation and an MCP server for Claude Code come next.

## Setup

Needs Node 24+, pnpm and Docker.

```bash
pnpm install
cp .env.example .env
cp companies.example.yaml companies.yaml   # then put your own companies in it
cp profile.example.yaml profile.yaml       # your languages and the files your facts come from
pnpm db:up
pnpm db:migrate up
pnpm db:migrate:test
pnpm test
```

The first `pnpm db:up` creates both databases: `job_radar` and `job_radar_test` (tests never touch the real one).
The first search or fetch downloads the embedding model (`Xenova/bge-small-en-v1.5`, about 35 MB).

## Commands

```bash
pnpm radar companies check          # does every board in companies.yaml answer?
pnpm radar fetch                    # fetch all boards, store new/changed/closed, embed new postings
pnpm radar new --since 2d           # postings first seen in the last 2 days (drop hidden, --all to show)
pnpm radar search "frontend react"  # hybrid search over open postings
pnpm radar facts                    # read your fact files, store the facts with vectors, list them
pnpm radar match                    # score open postings against the target role in profile.yaml
pnpm radar new --sort score         # new postings, best match first
pnpm radar label 1734 fit            # your verdict on a posting (fit or no)
pnpm radar eval                     # how well the ranking puts your fits first
pnpm api                            # HTTP API on http://localhost:3000
```

A company's first fetch is stored as a baseline: those postings were open before the radar saw them, so
`radar new` does not list them. Companies removed from `companies.yaml` are hidden on the next fetch.

## HTTP API

- `GET /postings?q=&since=2d&includeDropped=false&limit=20&cursor=` — newest first with keyset (cursor)
  pagination; with `q`, search results (one page).
- `GET /postings/:id` — one posting with its full text, or 404.
- `GET /matches?since=2d&version=&limit=20` — best-scored postings (after `radar match`), with the facts they match.

## Sources

Only public, unauthenticated job-board endpoints; no scraping.

| ATS        | Endpoint                                                                 |
| ---------- | ------------------------------------------------------------------------ |
| Greenhouse | `boards-api.greenhouse.io/v1/boards/{board}/jobs?content=true`           |
| Lever      | `api.lever.co/v0/postings/{board}?mode=json`                             |
| Ashby      | `api.ashbyhq.com/posting-api/job-board/{board}?includeCompensation=true` |
| Recruitee  | `{board}.recruitee.com/api/offers/`                                      |
| Workable   | `apply.workable.com/api/v1/widget/accounts/{board}?details=true`         |

Workable returns no description without `details=true`.
