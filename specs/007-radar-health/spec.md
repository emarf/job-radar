# Feature Specification: `radar health`

**Feature Branch**: `spec/007-radar-health` | **Created**: 2026-12-31 | **Input**: the grill on 2026-12-31

**Status**: Approved by Raman on 2026-12-31 (spec gate)

## Summary

Raman does not see when a company stops giving postings. An empty board counts as "ok", and only a digest names failing
companies.

The new command `radar health` shows companies that fail or are silent for too long, the drops of each filter step,
and the load times. The hourly Telegram message gets one health line, only when something is broken. It names one
problem for 7 days. There is no dashboard and no constant database monitoring.

- **Load**: one try to read a company's board, one row in `fetch_runs`. Its time is its start time. The row is written
  only when the load ends, so no rule sees a load that still runs or was stopped. A **good load** has no error, but the
  board can be empty.
- **Problem**: a **failing** (D1) or **silent** (D2) company.
- **Shown**: Telegram accepted a message with the health line.
- **Expired**: a problem whose first shown line is 7 days old or more (D5).

The command (all companies are invented):

```text
job-radar health, 2026-12-31 15:20
last good load: 2026-12-31 15:04 (16 minutes ago)

PROBLEMS: 2
  Acme Robotics   no good load since 2026-12-30 09:02 (30 errors), last error: HTTP 500
  Blue Yak        0 open postings since 2026-12-29 14:03, 40 before

LAST LOAD FAILED: 1
  Cedar Labs      1 error, last good load 2026-12-31 14:02
NO OPEN POSTINGS: 2
  Dune Soft       since 2026-12-20 11:01
  Elm Data        never had one
NO NEW POSTING FOR 30 DAYS: 1
  Fig Systems     newest first seen 2026-11-25
DROPPED AUTOMATICALLY IN THE LAST 30 DAYS: 1
  Gull Works      2026-12-27, board gone

FILTERS: postings first seen in the last 7 days and open now
  new 214 = location 120 + role 71 + experience 6 + unclear 4 + fit 13
  These are the verdicts of today, not those of the day when each posting came.

LOAD TIMES: good loads of the last 7 days, 5 slowest companies
  Hazel Cloud     median 48 s, longest 2 h 11 min
  Iris Tech       median 21 s, longest 40 s
  (3 more rows)
  A time can include sleep of the computer. The radar cannot tell sleep from a slow load.

See also: radar schedule status
```

The hourly message, when nothing new fits:

```text
job-radar 10:00: nothing new since 09:00
health: 2 problems. Acme Robotics: no good load since 2026-12-30 09:02 (25 errors). Blue Yak: 0 open postings since 2026-12-29 14:03, 40 before. More: radar health
companies: 118 ok, 1 failed
...
```

## User Scenarios & Testing _(mandatory)_

Tests use fakes, a fixed clock, a temporary state folder and the test database. They write old load rows directly.

### User Story 1 - Telegram tells me that a company is broken (Priority: P1)

Each scenario ends with a scheduled run. The load of that run counts.

1. Last good load 25 hours ago, 3 errors since: the line comes. 2 errors, or a good load 23 hours ago: no line.
2. From 40 open postings to 0, and a good load 24 hours later finds 0: the line comes. After 23 hours: no line.
3. From 4 to 0, from 40 to 5, or always 0: no line.
4. Line shown at 10:00, and the problem lasts: the next line comes at 10:00 the next day.
5. A shown at 10:00, and B appears at 16:00: the 16:00 line names B and A. The next line comes at 16:00 the next day.
6. The Telegram send of a due line fails: the next message has the line, also when macOS delivered the digest.
7. Raman removes a company with a shown problem: no message says that it ended. After a run without it, he adds it again
   the same day with the same problem: a line comes at once.
8. A due line and a digest: the line is the first footer line, and there is no `Failing:` footer.
9. A problem first shown at 10:00 lasts: 7 lines come, one a day. From 10:00 on day 8, only the command shows it.
10. A is expired and B appears: the line has `1 problem` and names only B.
11. A is silent and expired, then becomes failing, or works again and then breaks again: a line at once, new 7 days.
12. All companies fail for 25 hours: no line. In the next run only A fails: the line names only A.

### User Story 2 - I look at the state of the radar (Priority: P1)

1. With the data of the example, `radar health` prints these sections in this order.
2. Last good load 3 days ago: it says that the data is old, not `No problems found.`
3. With any data: no table and no state file changes, and no request goes out.
4. All companies failed in the last run: the command lists all of them.

### Edge Cases

- **Errors after a company went to 0**: the start of the silence stays. If they go on, the company is failing.
- **A company is removed or dropped**: it is not active, so its problem ends. `companies.yaml` counts from the next
  hourly run or `radar fetch`.
- **A company comes back**: its old loads and errors count. So one new error can make it failing, and one good load
  silent.
- **A company recovers and breaks again**: one good load ends a failure, one open posting ends a silence. The 24 hours
  then start again.
- **A repost with a new number**: one new and one closed, so the open count stays right.
- **The computer was off for two days**: the hours count. But a silent company needs a good load after them, and a
  failing company needs 3 errors in total.
- **All companies fail in one run**: a whole-run failure (spec 001, D11), with no line and no change of the line state.
  In the first run after it, D1 and D5 decide as usual.
- **The line state is missing or damaged**: the line is due, and the 7 days of each problem start again.
- **The run stops between send and store**: the next run sends the line again.
- **The first run after this feature ships**: one line shows all problems, and the 7 days of each start.
- **Two runs near the same time**: the run lock lets only one work. The other changes no line state.
- **`radar fetch` by hand**: its loads count. It sends nothing and changes no line state.

## Decisions

All are dated 2026-12-31. "Raman" marks his answers, "default" an orchestrator default from the grill, **NEW** what
this spec adds. He approved all at the spec gate, with one change: the 7 days in D5. _Test_ lists only what the scenarios
do not cover.

**D1 (default). A company is failing when it had no good load for 24 hours and has at least 3 errors since the last
good load.** **NEW**: without any good load, the 24 hours start at its first load. Errors of a whole-run failure
count for each company.
_Why_: the errors prove that the radar tried. _Rejected_: 3 errors in a row, as today. It reports outages that end
without help. _Test_: no good load.

**D2 (Raman). A company is silent when it had 5 or more open postings and now has 0 for 24 hours.** **NEW**, the exact
rule for a company with 0 open postings:

- The start is the last load that closed a posting.
- "Had" is the highest open count in the 7 days before the start, including the count when they began. The open count
  after a load is the sum of new minus closed postings of all loads up to it. The stored "new" count includes postings
  that came back, so each adds 1.
- "For 24 hours" means that a good load 24 hours or more after the start found 0.

_Why_: all of this is stored. The 7 days catch a break in two steps (40, 3, 0), but not a company that slowly fills
its last jobs. _Rejected_: the highest count ever. It would report each company that slowly stops hiring. _Test_: 40
to 3 to 0 in one day, 5 to 0 with one posting closed every 10 days, a posting that closes and comes back.

**D3 (Raman). Other silent companies are in the command only.** A partial drop (40 to 5) gives no alert (default) and
is not listed (**NEW**).
_Why_: these are often normal, and a line that is often wrong loses its reader. _Rejected_: an alert after 7 days with 0.

**D4 (NEW). The line and the command use one rule set for active companies.** Each company has one entry. The first
match wins: failing, silent, last load failed, no open postings, no posting first seen in 30 days. The command also
names automatically dropped companies (default), **NEW**: of the last 30 days, if still not active. An active company
without a finished load is in no list.
_Why_: two rule sets would disagree one day. _Rejected_: a company in each list that fits, which repeats one fact.
_Test_: the same problems in line and command when none is expired, a company that fits three lists, a dropped company
that Raman added again, a company without a load.

**D5 (Raman). The line comes when a problem appears, then once a day while it lasts. It names one problem for 7 days,
counted from the first shown line that named it.** **NEW**, except the 7 days:

- The line state, in `state.json`, keeps the time of the last shown line, and of the first one for each problem
  (company and kind).
- These times and "now" in each comparison are the start of the run, not the time of the send.
- The line does not name or count an expired problem. The command still shows it.
- The line is due when a problem is not in the state. It is also due when a problem is not expired and the last shown
  line is 23 hours 30 minutes old or more, or in the future.
- A line covers all problems that are not expired, so they share one daily time.
- Each run removes ended problems from the state. No message says that a company works again.
- An expired problem stays in the state until it ends, so it never starts again by itself.
- A new kind (silent to failing), or a problem that ended and came back, is a new problem with new 7 days.
- Run times shift a little, so a problem can get 8 lines and not 7. This is accepted.

_Why_: a company that really stopped hiring would give a line each day, and a line that is often useless loses its
reader. Runs do not start at the exact second, so a full 24 hours would often move the line one hour. _Rejected_: a line
each day without an end. A daily time per problem, which gives several lines a day. _Test_: a damaged state, a slow send.

**D6 (NEW). Only a line that Telegram accepted counts as shown.** Else the next run tries again. macOS does not count,
because it does not show the line.
_Why_: a failed message must not lose a problem. _Rejected_: one try per day.

**D7 (Raman). The line is in the usual hourly message, never in its own.** **NEW**:

- In a digest, it is the first footer line, also in the HTML list file. The macOS notification does not change.
- With nothing new, it is the second line.
- When no message goes out (for example `HOURLY_SUMMARY` is off and nothing is new), a due line waits for the next
  one.
- Without Telegram, no line is shown. So the 7 days do not start, the line is always due, and each list file has it.
- It has at most 600 characters, as the footer now. New problems come first, then the order is by name. Problems
  behind "and N more" count as shown. A long digest loses posting lines, never the health line.

_Why_: with the summary off, he wants fewer messages. _Rejected_: a separate message then. _Test_: one per point, 60
problems with long names that expire together.

**D8 (default). The line replaces the `Failing:` footer.** Other footer lines stay.

- **Lost**: the name of a failing company after about 3 hours, and in every digest. In the first 24 hours and after the
  7 days, the message has only the count ("1 failed").
- **Gained**: names on days with no digest, silent companies, start times.

_Why_: two lines with different rules would confuse. _Rejected_: keep both. _Test_: 3 errors in 3 hours give no name.

**D9 (default). The filter counts are the present verdicts of the last 7 days.** **NEW**: set and groups are those of
the hourly summary (spec 004, D5), so without first loads and postings over the age limit.
_Why_: past verdicts are not stored. _Rejected_: a table with counts per run, which needs a migration. Jobs that a
board marks as unlisted are not stored. Postings hidden as applied count as "fit". _Test_: a changed verdict counts
once, as the new one. The groups add up to the total.

**D10 (NEW). The lists are complete, and outside text is cleaned.** The last error is one line of at most 120
characters. Names and errors lose their control characters.
_Why_: he wants to see everything, and an error can hold a stranger's text. _Rejected_: 20 rows per list. _Test_: a
list of 50, a name and an error with line breaks and terminal codes.

**D11 (default). Load times come from stored data.** **NEW**: median and longest good load of the last 7 days, for the
5 companies with the highest median. A fixed remark names sleep. A load that ends before it starts is left out.
_Why_: one sleep hardly changes the median. Start and end come from two clocks. _Rejected_: mark long times as sleep.
That can hide a slow board. _Test_: one load of 2 h 11 min among loads of 48 s, a load that ends before it starts.

**D12 (default). The command shows the age of the last good load. There is no second launchd job.** **NEW**: when it
is over 24 hours old or missing, the next line is `The data is old. Check radar schedule status.`
_Why_: when the radar stands still, no new errors come, so the lists look healthy. _Rejected_: a second job. It does
not help while the Mac is off. _Test_: only failed loads.

**D13 (NEW). Exit code 0 means that the report was printed, also with problems.** An empty list has no section.

- No load stored: only `No load yet. Run radar fetch.`
- No problem, data not old: `No problems found.`
- No good load at all: `last good load: never`
- No good load in 7 days: `LOAD TIMES: no good load in the last 7 days`
- Database down: only `The database is not reachable. Start it with pnpm run db:up.`, exit code 1
- Another read error: only `The health data cannot be read.`, exit code 1

_Why_: code 1 for a problem would look like a broken command. _Rejected_: code 1 for problems. No script needs it.
_Test_: one per case.

**D14 (NEW). The command only reads.** It takes no lock, sends nothing, and does not count as "shown".
_Why_: he can run it at any time, also during a run. _Rejected_: mark problems as seen. That would hide the
daily line.

**D15 (NEW). A failed health step never fails the run.** The message goes out without the line, the line state does
not change, and the run log gets a fixed text.
_Why_: the postings matter more. _Rejected_: a whole-run failure, as today for the footer. _Test_: a health query that
throws, with and without a digest.

**D16 (NEW). Where the output can go.** Names, counts and times go only to the terminal, Raman's Telegram chat and the
local list file. Error text goes to the terminal only. The line state keeps the database number of a company, not the
name. The repository and pull requests hold invented companies only.
_Why_: the list shows whom Raman watches. Telegram gets such names now. _Rejected_: no names. He would need the Mac to
learn them. _Test_: Telegram text, list file and line state hold no error text.

## Requirements _(mandatory)_

- **FR-001**: The feature MUST follow D1 to D16, with no migration.
- **FR-002**: A run MUST find the problems after its loads and the automatic drop, and before the send.
- **FR-003**: The line MUST be `health: <N> problem(s). <entry>. <entry>. More: radar health`, with `and <K> more.`
  before `More:` when entries are cut. N counts all problems that are not expired. The word is
  `problem` for 1, else `problems`. The entries are:
  - `<company>: no good load since <time> (<E> errors)`
  - `<company>: no good load yet, first try <time> (<E> errors)`
  - `<company>: 0 open postings since <time>, <H> before`
- **FR-004**: Times MUST be local, as `YYYY-MM-DD HH:MM`. Names in the line MUST be cleaned as in spec 001, D10.

## Changes to Earlier Specs

Each has a dated line of 2026-12-31.

- **Spec 001, D6, D7, D11, FR-003, FR-007, FR-015, story 3, footer edge cases**: the health line replaces the footer.
- **Spec 002, D10, D11, edge cases "ATS outage" and "dropped company"**: the same. An outage names a company after 24
  hours, for 7 days.
- **Spec 004, D8, FR-003, FR-004, story 1 scenario 16, edge case "summary text"**: a message with nothing new can have
  the health line, with company names.
- **Spec 004, FR-002, SC-006**: the list file, and the digest with the summary off, change by D8 only.

## Constitution Check

All principles and "What Must Not Change" hold. IV needs no amendment: the footer sends such names and facts now.

## Out of Scope

- History of counts or run times, a setting for the limits, an option to mute a company.
- Alerts for slow loads, dropped companies, or a radar that does not run.
- The state of Telegram, Notion, discovery and the automatic check (`radar schedule status`).

## Success Criteria _(mandatory)_

- **SC-001**: With one lasting problem, exactly 3 messages of 72 hourly runs have the line, and exactly 7 of 240 (test).
- **SC-002**: With no problem, or only expired ones, a message is as before, without a `Failing:` footer (test).
- **SC-003**: Raman can say from the output alone what is broken and since when. He checks this once, by hand.

## Assumptions

- No code removes load rows. After a change by hand to loads or postings, the start and "before" can be wrong.
- About 100 to 200 companies are active, so complete lists stay readable. This number is not checked.
