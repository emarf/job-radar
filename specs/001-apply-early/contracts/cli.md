# CLI contract

New commands. Existing commands keep names and inputs (FR-011).

| Command                       | Does                                                                                                                                                                                                        | Exit                                                               |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `radar schedule on`           | Writes the agent file, runs `bootout` then `bootstrap`. Prints the agent path and the next run time.                                                                                                        | 0; 1 on `launchctl` error                                          |
| `radar schedule off`          | `bootout`, removes the file. Works when it is already off.                                                                                                                                                  | 0                                                                  |
| `radar schedule status`       | Prints: schedule on or off; last run time and result with first error line; delivery error per channel; Telegram on or off (and which values are missing); run in progress, its start, "stuck" if over 2 h. | 0                                                                  |
| `radar schedule run` (hidden) | One scheduled run (the agent calls it).                                                                                                                                                                     | 0 after exit-on-lock or a handled failure; 1 on an unhandled crash |
| `radar notify test`           | Sends a test alert to each channel and prints the result per channel. Telegram off: says which values are missing.                                                                                          | 1 when no channel delivered                                        |
| `radar lag [--since 7d]`      | Prints count; median and worst for published → first seen, first seen → alerted, published → alerted; count left out for bad dates; adapters without `published_at` with counts.                            | 0                                                                  |

`radar fetch` (manual): takes the run lock. Live scheduled run: prints "a scheduled run is in progress", exit 1.
Live holder older than 2 h: prints "a run has been stuck since HH:MM", exit 1. Dead holder: takes over. Otherwise
output is as today. It sends no alert.

Environment (`.env`): `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`. Both empty in `.env.example`.

## Telegram message (plain text, no parse mode)

_2026-12-23, Raman: the age is in words, and the order is by age group, then score (spec FR-001)._

```text
job-radar: 4 new postings
1. 0.742 · Senior Engineer · Acme · posted 2 hours ago · https://…
2. no score · Backend Dev · Beta · first seen 1 hour ago · no link
…
and 12 more
Failing: Acme (3), Beta (5)
```

Each field is cleaned and cut to 120 characters (D10). Whole text at most 4,096 characters. Only the fields of FR-007.

## Failure alert texts (fixed, no error text)

- `database`: "job-radar: the database is not reachable at HH:MM. Start it with `pnpm run db:up`."
- `config`: "job-radar: companies.yaml or profile.yaml is missing or unusable (HH:MM). Fix the file."
- `scoring`: "job-radar: embedding or scoring failed (HH:MM). Run `pnpm radar match` by hand to see the error."
- `all-fetches-failed`: "job-radar: every company fetch failed (HH:MM). Check the network."
- `stuck`: "job-radar: a run has been stuck since HH:MM"
- `crash`: "job-radar: a run crashed (HH:MM). See `radar schedule status`."
