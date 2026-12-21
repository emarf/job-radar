# Research: A Telegram report every hour

No network and no new technology. Each point below is a choice inside the existing code.

## R1. Window bounds are exclusive at the start

- **Decision**: count postings with `first_seen_at > start AND first_seen_at <= end` (spec D4, D5).
- **Why**: `listNewPostings` uses `>= since` and has no upper bound. The end of one window is the start of the next, so
  a posting first seen exactly at the boundary would count twice with `>=`. The run lock keeps every manual fetch out
  of a run, so nothing is first seen after the run start.
- **Parity check**: a test calls `listNewPostings(db, start, true)`, drops the postings first seen exactly at `start`,
  and compares verdict counts with `countWindow`. This is spec story 1, scenario 4.
- **Alternative**: change `listNewPostings` to a strict bound. Rejected: `radar new` and the MCP tools use it, and
  "What Must Not Change" item 8 keeps their output.

## R2. Role versus location

- **Decision**: one SQL with `count(*) FILTER (...)`: drop with `role_reason IS NOT NULL` is role, other drops are
  location, then `unclear` and `ok`. `verdict` decides the drop set (XI).
- **Why**: migration 0008 builds `verdict` from both rules and puts the role rule first, so a posting that both rules
  drop is role, as spec D5 says. `role_reason` is read only to split.

## R3. Hidden count (H)

- **Decision**: `listWindowFit` returns the fit postings of the window. `countHidden` (pure, in `summary.ts`) runs
  `matchApplied` on each with the rows of this run's Notion read and counts the `hide` results.
- **Why**: the filter lives in `matchApplied` (feature 3). A second copy in SQL would drift. H is a part of F, so it
  never counts a posting twice.
- **Off or failed Notion**: the rows are empty and H is "unknown", so the line is left out (D7).
- **Documented**: constitution IV 2.2.0 allows this count.

## R4. Where the window end is stored

- **Decision**: `reportWindowEnd` (ISO string) in `state.json`, written in the same `writeState` call that records the
  delivery.
- **Why**: spec FR-006 and "no migration". `state.json` already holds the delivery, Notion and discovery state.
- **Moves only when** Telegram answered `ok` to a summary-only message or to a digest with summary lines. A failure
  text, a manual fetch, a failed send and a run with the summary off leave it alone.
- **Clock back**: a stored end after the run start is ignored (window = last hour, D4).

## R5. Summary-only send and the delivery entry

- **Decision**: `run.ts` calls `sendTelegram` directly and writes `delivery.telegram`. It keeps `delivery.mac` as it
  was. `deliver` stays the digest path.
- **Why**: `deliver` starts both channels and writes a list file. A summary-only message must reach neither macOS nor
  the file (FR-002, FR-014).

## R6. Digest tail and the 4,096 limit

- **Decision**: `telegramText` gets an optional summary block. The tail is footer, then `summary since <start>`, then
  the summary lines. `build(n)` keeps the tail whole and the loop that cuts posting lines stays.
- **Why**: FR-007. The summary is about 300 characters and the footer is at most 600, so the tail always fits.
- **Check**: a test with 60 long posting lines.

## R7. Discovery line from the state

- **Decision**: read `state.discovery` with the local day of the run:
  - `day` is not today: "not run yet".
  - `stepFailed === today`: "failed". A later good attempt writes a state without `stepFailed`, so the latest attempt
    decides.
  - else `addedToday` added, and ", failed: <names>" for sources whose latest result is `failed` or `missing`, in the
    fixed order target list, HN, Jobicy, WWR. `off`, `none`, `ok` and `retry`-marked carried results are not named.
- **Why**: spec D7. The state already holds `addedToday`, `stepFailed` and per-source results (feature 2).

## R8. Failure text while the alert is not due

- **Decision**: in `fail()`, a new branch when `failureAlertDue` is false: if the summary is on and Telegram is on, call
  `sendTelegram(failureText(kind, at))`, write `delivery.telegram`, and leave `lastFailureAlertAt` and
  `reportWindowEnd` as they are.
- **Why**: spec D10 and FR-011. The macOS side keeps the 6-hour rule. This is the last task because it touches the
  same file as the summary send.

## R9. Count failure

- **Decision**: build the summary inside one `try`. A throw gives `summary = undefined`: a digest goes out without
  summary lines, a run with no digest sends nothing, the window does not move, no failure alert (FR-009). The run logs
  one fixed stderr line, as the Notion step does.

## R10. The setting

- **Decision**: parse `HOURLY_SUMMARY` in `summaryOn(env)`. Only "0", "false" and "off" turn it off.
- **Why**: spec D11. A typo must not turn the report off.
