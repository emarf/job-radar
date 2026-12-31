# Feature Specification: `radar health`

**Feature Branch**: `spec/007-radar-health`

**Created**: 2026-12-31

**Status**: Draft, waits for the spec gate

**Input**: From the grill on 2026-12-31. A command `radar health` shows companies that fail or are silent for too long. It
also shows the drops of each filter step and the load times. Telegram gets one line, only when something is broken. No dashboard and
no constant database monitoring.

## Summary

Today a company can stop giving postings and Raman does not see it. A board that answers with an empty list counts as
"ok". The names of failing companies come only in a digest, so a quiet day hides them. Nobody tells him when the radar
drops a discovered company.

This feature adds a command that shows the state of the companies, the filters and the loads. It also adds one health
line to the hourly Telegram message. The line comes when a problem appears, then once a day while it lasts. It replaces
the `Failing:` footer.

### Words in this spec

- **Load**: one try to read the board of one company, by the hourly run or by `radar fetch`. Each load has one stored
  row (`fetch_runs`). A **good load** ended without an error, also when the board was empty.
- **Failing company** and **silent company**: the two kinds of problem, D1 and D2. Nothing else is a problem here.
- **Hourly message**: the one Telegram message of a scheduled run (spec 004, D1).

### What it looks like

All companies in the examples are invented. The command, on 2026-12-31 at 15:20:

```text
job-radar health, 2026-12-31 15:20
last good load: 2026-12-31 15:04 (16 minutes ago)
last scheduled run: 2026-12-31 15:00, 6 min, nothing-new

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
  Juno Apps       median 9 s, longest 15 s
  Kite Bank       median 6 s, longest 9 s
  Lark Games      median 4 s, longest 7 s
  A time can include sleep of the computer. The radar cannot tell sleep from a slow load.

See also: radar schedule status
```

The hourly message, on 2026-12-31 at 10:00, when nothing new fits:

```text
job-radar 10:00: nothing new since 09:00
health: 2 problems. Acme Robotics: no good load since 2026-12-30 09:02 (25 errors). Blue Yak: 0 open postings since 2026-12-29 14:03, 40 before. More: radar health
companies: 118 ok, 1 failed
...
```

## User Scenarios & Testing _(mandatory)_

All tests use invented companies, fake ATS answers, fake channels, a fixed clock, a temporary state folder and the test
database. "Shown" means that Telegram accepted a message with the health line.

### User Story 1 - Telegram tells me that a company is broken (Priority: P1)

Raman reads the hourly message. When a company fails or goes silent, one line names it.

**Why this priority**: Without it, he finds a broken company only by chance.

**Independent Test**: Store load rows and postings, do scheduled runs at different times, and read the Telegram texts.

**Acceptance Scenarios**:

1. **Given** a company with its last good load 25 hours ago and 3 errors since, **When** a run ends, **Then** the
   message has the health line with its name (D1). With 2 errors, or with a good load 23 hours ago, there is no line.
2. **Given** a company that went from 40 open postings to 0, **When** a good load at least 24 hours later still finds 0,
   **Then** the message has the line with "40 before" (D2). After 23 hours there is no line.
3. **Given** a company that went from 4 to 0, from 40 to 5, or that always had 0, **When** a run ends, **Then** there is
   no line (D2, D3).
4. **Given** a line shown at 10:00, **When** the same problem lasts, **Then** the runs from 11:00 to 09:00 the next day
   have no line, **And** the run at 10:00 has one (D5).
5. **Given** problem A shown at 10:00, **When** problem B appears at 16:00, **Then** the 16:00 line names A and B,
   **And** the next line comes at 16:00 the next day (D5).
6. **Given** a due line and a Telegram send that fails, **When** the next run ends, **Then** its message has the line
   (D6).
7. **Given** a problem that ends, **When** the next run ends, **Then** no message says so. If the problem comes back, a
   line comes at once, also on the same day (D5).
8. **Given** a due line, **When** the run sends a digest, **Then** the line is the first footer line, **And** there is no
   `Failing:` footer (D7, D8).

---

### User Story 2 - I look at the state of the radar (Priority: P1)

Raman runs `radar health` and sees the problems, the quieter signs, the filter counts and the load times.

**Why this priority**: The line says that something is broken. The command shows what and since when.

**Independent Test**: Fill the test database, run the command with a fixed clock, and compare the printed text.

**Acceptance Scenarios**:

1. **Given** the data of the example, **When** he runs the command, **Then** it prints the sections of the example in
   that order, and the exit code is 0 (D9, D13).
2. **Given** no problem and a good load in the last 24 hours, **When** he runs it, **Then** it prints
   `No problems found.` in place of the problem list, with exit code 0 (D13).
3. **Given** no load is stored, **When** he runs it, **Then** it prints only `No load yet. Run radar fetch.`, with exit
   code 0 (D13).
4. **Given** the database is down, **When** he runs it, **Then** it prints one fixed error line and the exit code is 1
   (D13).
5. **Given** the last good load of all companies is 3 days old, **When** he runs it, **Then** the output says that the
   data is old, **And** it does not say `No problems found.` (D12).
6. **Given** any data, **When** he runs it, **Then** no table and no state file changes, and no request goes out (D14).
7. **Given** one load of 2 hours 11 minutes among loads of 48 seconds, **When** he runs it, **Then** he sees the median,
   the longest time and the remark about sleep (D11).

---

### Edge Cases

- **Errors after a company went to 0**: an error closes nothing and opens nothing, so the start of the silence stays.
  Only a good load can show that the 0 lasts (D2). If the errors go on, the company becomes a failing company.
- **A company is failing and silent**: it shows once, as failing. That is the newer fact (D4).
- **A company is turned off, removed or dropped**: it is not active, so its problem ends without a message. A company
  that Raman removes from `companies.yaml` stays active in the database until the next load of the list. Until then the
  command shows it.
- **A turned-off company comes back**: its old loads count. If it was at 0 before and the first good load finds 0, it is
  silent at once. If its last good load is old, it is failing after 3 errors.
- **A company recovers and breaks again**: one open posting ends the silence. When the count goes to 0 again, a new 24
  hours start, and the 7 days of D2 are those before the new start.
- **The computer slept for more than 24 hours**: the hours count, but a sleeping computer has no loads. So a silent
  company still needs a good load after the sleep, and a failing company still needs 3 errors.
- **Network errors for more than 24 hours, then the network is back**: each good load clears its company. A company whose
  first load then fails for its own reason is named, and the next good load clears it.
- **All companies fail in one run**: that is a whole-run failure (spec 001, D11). Its text has no health line.
- **The state file is missing or broken**: the line is due. The worst case is one extra line.
- **The first run after this feature ships**: it shows all problems that exist then, in one line.
- **`radar fetch` by hand**: its loads count for D1 and D2. It sends nothing and does not change what was shown.

## Decisions

All are dated 2026-12-31. "Raman" marks his answers in the grill. "Default" marks an orchestrator default from the grill
notes. **NEW** marks what this spec adds. Raman checks the defaults and the NEW parts at the spec gate.

**D1 (default). A company is failing when it had no good load for 24 hours and has at least 3 errors since the last good
load.** **NEW**: without any good load, the 24 hours start at its first load.
_Why_: the errors prove that the radar tried, so sleep alone is not a failure. _Rejected_: 3 errors in a row, as today.
It reports outages that end without help. _Test_: S1.1, and a company with no good load.

**D2 (Raman). A company is silent when it had 5 or more open postings and now has 0 for 24 hours.** **NEW**, the exact
rule for a company with 0 open postings:

- The start is the start time of the last load that closed a posting. That load made the count 0.
- "Had" is the highest open count at any moment in the 7 days before the start. This includes the count that was valid
  when the 7 days began. The open count after a load is the sum of new minus closed postings of all loads up to it.
- "For 24 hours" means that a good load began 24 hours or more after the start and still found 0.

_Why_: all of this is stored. The 7 days catch a board that breaks in two steps (40, 3, 0). They leave out a company
that slowly fills its last jobs. _Rejected_: the highest count ever. Each company that stops hiring would then give a
line every day. _Test_: S1.2, S1.3, 40 to 3 to 0 in one day, and 5 to 0 with one posting closed every 10 days.

**D3 (Raman, default). Nothing else gives an alert.** Other companies with 0 open postings and companies with no new
posting are in the command only. A partial drop (40 to 5) is in neither.
_Why_: these are often normal, and nobody reads a line that is often wrong. _Rejected_: an alert after 7 days with 0
open postings. _Test_: S1.3.

**D4 (NEW). The line and the command use one rule set, and only active companies count.** A company has one entry at
most. The first match wins: failing, silent, last load failed, no open postings, no new posting for 30 days. For the
last one, the newest first-seen time of its postings, open or closed, is 30 days old or more. "Dropped automatically" is
separate: dropped companies that are not active, for 30 days.
_Why_: two rule sets would disagree one day. _Rejected_: a company in each list that fits, which repeats one fact.
_Test_: a company that fits three lists, and a dropped company that Raman added again by hand.

**D5 (Raman). The line comes when a problem appears, then once a day while it lasts.** **NEW**, how this works:

- The run state (`state.json`) keeps the time of the last shown line and the problems that it covered.
- The line is due when a problem of now is not in the state. It is also due when a problem lasts and the last shown line
  is 23 hours 30 minutes old or more. A stored time in the future counts as old.
- A line always covers all problems of now. So two problems share one line and one daily time.
- Each run removes ended problems from the state, also when it sends no line. There is no "works again" message.
- There is no last day. The line stops when the company recovers or when Raman removes the company.

_Why_: runs do not start at the exact second, so a full 24 hours would move the line one hour later on many days.
_Rejected_: a daily time per problem, which gives several lines a day. _Test_: S1.4, S1.5, S1.7.

**D6 (NEW). Only a line that Telegram accepted counts as shown.** If Telegram fails, the time and the new problems are not
stored, so the next run tries again. A macOS notification does not count, because it does not hold the line.
_Why_: a problem must not be lost with a dropped message. _Rejected_: one try per day. _Test_: S1.6, and a digest that
only macOS delivered.

**D7 (NEW). The line can be in both kinds of hourly message, and never in its own message.**

- With new postings (the digest), it is the first footer line, where `Failing:` was. The HTML list file of the digest
  gets the same line. The macOS notification does not change.
- With nothing new, it is the second line, before the summary lines.
- With `HOURLY_SUMMARY` off, there is no message without postings, so a due line waits for the next digest. It also
  waits when no message goes out for another reason, such as a whole-run failure.
- Without Telegram, the line is always due, so the list file of each digest has it.
- It has at most 600 characters, as the footer now. New problems come first, then the order is by name. Problems behind
  "and N more" count as shown.

_Why_: he asked for one line in the usual message. If he turned the summary off, he wants fewer messages. _Rejected_: a
separate message when the summary is off. _Test_: S1.8, one test per point, and 60 problems with long names.

**D8 (default). The line replaces the `Failing:` footer.** The discovery and Notion footer lines stay.

- **Lost**: the name of a failing company after about 3 hours, and its name in every digest. In the first 24 hours, the
  hourly message has only the count ("1 failed").
- **Gained**: names on days with no digest, silent companies, the time since when, and less repetition. The command shows
  a company after its first error.

_Why_: two lines with different rules about one company would confuse. _Rejected_: keep both. _Test_: S1.8, and a company
with 3 errors in 3 hours that no message names.

**D9 (default). The filter counts are the present verdicts of open postings.** The set and the groups are those of the
hourly summary (spec 004, D5), for the last 7 days. The output says that these are the verdicts of today.
_Why_: each load computes the verdicts again, so past ones are not stored. _Rejected_: a table with counts per run, which
needs a migration. Two drops are not stored and not shown: jobs that a board marks as unlisted, and postings hidden as
applied. _Test_: a posting whose verdict changed counts once, with the new verdict. The groups add up to the total.

**D10 (NEW). The lists are complete, and all outside text is cleaned.** Only the load times are cut, to the 5 slowest
companies. The last error is one line of at most 120 characters. Names and errors lose their control characters.
_Why_: he runs the command to see everything, and an error can hold text from a stranger's server. _Rejected_: 20 rows per
list. _Test_: a list of 50, and a name and an error with line breaks and terminal codes.

**D11 (default). The command shows load times from stored data.** **NEW**: it shows the median and the longest time of the
good loads of the last 7 days, for the 5 companies with the highest median. A fixed remark says that a time can include
sleep. Loads with no end, or with an end before the start, are left out and counted: `<N> loads without a usable time`.
The time of the last scheduled run comes from the run state. It can include sleep too, but not discovery.
_Why_: one sleep hardly changes the median. Start and end come from two clocks, so an end before the start is possible.
_Rejected_: mark times over a limit as sleep. That is a guess, and it can hide a slow board. _Test_: S2.7, and a load
that ends before it starts.

**D12 (default). The command shows the age of the last good load, and no second job watches the radar.** **NEW**: when no
good load is newer than 24 hours, the next line is `The data is old. Check radar schedule status.` The text
`No problems found.` is then not printed. Without any good load, the age line is `last good load: never`.
_Why_: when the radar stands still, no new errors come, so the lists look healthy. _Rejected_: a second scheduled job. It
does not help while the Mac is off. _Test_: S2.5, and only failed loads.

**D13 (NEW). Exit code 0 means that the report was printed, also when it shows problems.** The special cases:

| Case                          | Output                                                                                          | Exit code |
| ----------------------------- | ----------------------------------------------------------------------------------------------- | --------- |
| No load stored                | only `No load yet. Run radar fetch.`                                                            | 0         |
| All healthy                   | `No problems found.` in place of the problem list. The other sections stay. Empty lists do not. | 0         |
| No good load in 7 days        | `LOAD TIMES: no good load in the last 7 days`                                                   | 0         |
| No scheduled run yet          | `last scheduled run: none`                                                                      | 0         |
| Database down                 | only `The database is not reachable. Start it with pnpm run db:up.`                             | 1         |
| Another error during the read | only `The health data cannot be read.`                                                          | 1         |

The two error texts go to the error output, with no connection data.
_Why_: a person reads the output, and code 1 for a problem would look like a broken command. _Rejected_: code 1 for each
problem. Only a script needs that, and there is none. _Test_: one per row.

**D14 (NEW). The command only reads.** It takes no lock, sends nothing, makes no request, and does not count as "shown".
During an hourly run it shows the loads that are stored so far.
_Why_: he can run it at any time with no effect on the alerts. _Rejected_: mark problems as seen when the command shows
them. That would hide the daily line. _Test_: S2.6.

**D15 (NEW). A failed health step never fails the run.** The message goes out without the line, the state does not change,
and the run log gets a fixed text.
_Why_: the postings matter more. _Rejected_: a whole-run failure, as a failed footer query gives today. _Test_: a health
query that throws, with a digest and without one.

**D16 (NEW). Where the output can go.** Company names, counts and times can go to the terminal, to Raman's own Telegram
chat and to the local HTML list file. Error text goes to the terminal only. Nothing goes to the HTTP API, the MCP tools,
`claude -p` or another host. The run state keeps the database number of a company and the kind, not the name. The
repository, the tests and the pull requests hold invented companies only, never real output.
_Why_: the companies are public, but the list shows whom Raman watches. Telegram gets such names in the footer now.
_Rejected_: a line with no names. He would need the Mac to learn which company it is. _Test_: with an error stored, the
Telegram text and the list file do not hold it.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: The radar MUST find failing and silent companies by D1, D2 and D4, from stored data, with no migration.
- **FR-002**: A scheduled run MUST compute the problems after its loads and the automatic drop, and before the send.
- **FR-003**: The line MUST be due as in D5, and count as shown as in D6.
- **FR-004**: The line MUST be in the places of D7 and MUST NOT cause a message or a macOS notification.
- **FR-005**: The line MUST have this form: `health: <N> problem(s). <entry>. <entry>. More: radar health`, with
  `and <K> more.` before `More:` when entries are cut. N is the number of all problems. The word is `problem` for 1 and
  `problems` for more. The entries are:
  - `<company>: no good load since <time> (<E> errors)`
  - `<company>: no good load yet, first try <time> (<E> errors)`
  - `<company>: 0 open postings since <time>, <H> before`
- **FR-006**: Times MUST be local time, as `YYYY-MM-DD HH:MM`.
- **FR-007**: The `Failing:` footer MUST be removed from the Telegram digest and the HTML list file (D8).
- **FR-008**: `radar health` MUST print the sections of the example in that order, with the rules of D4 and D9 to D13. It
  has no options.
- **FR-009**: `radar health` MUST NOT write, lock, send or make a request (D14).
- **FR-010**: A failure of the health step MUST NOT change the run result (D15).
- **FR-011**: Company names in the line MUST be cleaned as in spec 001, D10. The line MUST NOT hold error text (D16).

### Key Entities

- **Load** (`fetch_runs`): unchanged. Start, end, result, new and closed counts, error.
- **Problem** (computed, not stored): a company, its kind (failing or silent), since when, and one number.
- **Shown health line** (new, in the run state `state.json`): the time of the last shown line and the problems that it
  covered.

### Components and data

```mermaid
flowchart LR
  loads[("fetch_runs, postings,<br/>companies, discovered_companies")]
  rules["health rules<br/>failing, silent (D1, D2)"]
  run["hourly run<br/>after the loads"]
  state[("state.json<br/>last shown line,<br/>last run")]
  msg["hourly message<br/>digest or summary"]
  tg["Telegram"]
  html["HTML list file<br/>(digest only)"]
  cmd["radar health<br/>only reads"]
  term(["terminal"])

  loads --> rules
  rules --> run
  state -->|due?| run
  run -->|line, when due| msg
  msg --> tg
  msg --> html
  tg -->|accepted: shown| state
  rules --> cmd
  loads -->|filter counts, load times| cmd
  state -->|last run| cmd
  cmd --> term
```

## Changes to Earlier Specs

After the spec gate, each rule below gets a dated line. This branch does not change those files.

- **Spec 001, D11, FR-003, FR-007, FR-015 and story 3**: the failing-company footer becomes the health line. FR-007 (allowed
  Telegram content) gets the line of FR-005. The 600-character limit stays.
- **Spec 004, D8, FR-003, FR-004 and story 1, scenario 16**: a message with nothing new can have the health line as its
  second line. This line can hold company names. The summary lines themselves do not change.
- **Spec 004, FR-002 and SC-006**: the HTML list file, and the digest with the summary off, change by D8 only.

## Constitution Check

- **I, XIII**: each decision names its tests. They use the test database and invented data.
- **III**: company names and error text are untrusted. D10 and FR-011 clean them.
- **IV**: no amendment. The line holds public company names and facts about the radar's own work, as the footer does now.
  No new host and no new data to `claude -p`.
- **V**: the plan splits the work: the rules, then the command, then the line with its state and the footer removal.
- **VII to IX**: SQL that reads goes in `src/query`. The command only shapes the output.
- **X**: no migration.
- **XI**: the filter counts use `verdict`, through the counts of spec 004.
- **What Must Not Change**: all items hold. Item 8: no existing command changes, one new command comes.
- **II, VI, XII**: no ranking change, no new example file, no adapter change.

## Out of Scope

- A dashboard, database query monitoring, and history of the filter counts or run times.
- Alerts for slow loads, partial drops, dropped companies, or a radar that does not run.
- The state of Telegram, Notion, discovery and the automatic check. `radar schedule status` shows these.
- A setting for the limits (24 hours, 3 errors, 5 postings, 7 and 30 days). They are constants.
- An option to mute one company.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: With hourly runs and Telegram reachable, a problem is named in the first hourly message after it meets D1
  or D2 (tests).
- **SC-002**: In a test of 72 hourly runs with one problem that lasts from the first to the last run, exactly 3 messages
  have the line.
- **SC-003**: With no problem, a message has no health line and no `Failing:` footer. The rest of its text is the same
  as before this feature (tests).
- **SC-004**: The problems in the command and in the line are the same for the same data and time (test).
- **SC-005**: Raman can say from the output alone which company is broken, since when, and what the filter counts mean.
  He checks this once by hand.

## Assumptions

- The rows of loads are kept forever and nobody edits them by hand. No code removes them. If someone removes rows, the
  number "before" can be wrong. A company with an open posting is never called silent.
- The scheduled run starts every hour while the Mac is awake (spec 001, D2).
- About 100 to 200 companies are active, so a report with no list limit stays readable. The spec lane has no real
  numbers.
