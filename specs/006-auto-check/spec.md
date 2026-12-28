# Feature Specification: Automatic experience check

**Feature Branch**: `spec/auto-check`

**Created**: 2026-12-28

**Status**: Draft. Raman approves it at the spec gate, before any code.

**Input**: On 2026-12-28 Raman agreed to change constitution IV. The experience check may start on its own for new
postings, with a daily maximum. The grill notes hold nine proposed defaults, P1 to P9.

## Summary

The experience check of [spec 005](../005-experience-fit/spec.md) runs only when Raman starts it. Since the first check,
a digest holds only postings that the check or Raman found good. So a good posting waits until he starts a check: over
the last 21 days, the median from first seen to alerted was 4.0 days (7 days of data, 10 postings).

With this feature the hourly run checks new postings with a fitting title before it makes the digest. A posting that
fits goes out in the same run. The rubric, the facts and the posting text then go to Anthropic with no question each
time. Raman turns this on with one command, which first proves that a call works from launchd. It makes at most 30 calls
per local day. The manual `radar check` does not change.

## User Scenarios & Testing _(mandatory)_

All tests use a fake Claude Code runner, fake channels, a fixed clock, a temporary state folder and the test database.

### User Story 1 - A good posting reaches me in the same hour (Priority: P1)

The hourly run finds a new posting with a fitting title. It checks the posting and sends it with the reason.

**Why this priority**: This is the request.

**Independent Test**: Turn the switch on in the state folder, store a passed eval, and do one scheduled run.

**Acceptance Scenarios**:

1. **Given** the automatic check is on and this run stores posting P with a fitting title and the location `ok`,
   **When** the check answers "fits", **Then** the digest of the same run holds P with its reason line (D1).
2. **Given** posting Q that the title rule dropped, **When** the run ends, **Then** Q got no call, **And** Q is still in
   the count "not checked by experience" and in the next manual check (D2).
3. **Given** the answer for a posting is "unsure", or "fits" with an unclear location, **When** the run ends, **Then**
   the posting is not sent, the report counts it in "waiting for your answer", **And** the next `radar check` asks about
   it with no new call (D9).
4. **Given** 28 calls today and 5 waiting postings, **When** the run checks, **Then** it makes 2 calls, for the 2 newest
   postings. The other 3 wait for the next day or a manual check (D3).
5. **Given** a posting that the check rejected with an older rubric, **When** the run checks, **Then** it makes no call
   for it (D8).

---

### User Story 2 - I turn it on once and can turn it off (Priority: P1)

Raman runs `radar check auto on`. The command says what will be sent and asks. It then makes one test call from launchd
with invented data, and turns the check on only when that call works.

**Why this priority**: Without the switch, data would go out with no consent. Without the test, a check that works in
the terminal can fail in every hourly run.

**Independent Test**: Run the commands with a scripted terminal and a fake launchctl whose job writes a result, or none.

**Acceptance Scenarios**:

1. **Given** the feature is installed and Raman did nothing, **When** scheduled runs start, **Then** they make no call,
   and the messages are the same as before this feature (D4).
2. **Given** all conditions of D5 hold, **When** Raman answers "y" and the test call works, **Then** the command prints
   that the check is on, **And** the test call held only the example rubric, an invented fact and an invented posting.
3. **Given** the test call fails or gives no result, **When** the command ends, **Then** it prints the matching text of
   D5, exits with a non-zero code, **And** the switch is as it was before.
4. **Given** the eval did not pass or is missing, **When** Raman runs `radar check auto on`, **Then** it makes no call
   and says to run `radar check eval` (D10).
5. **Given** a run is in the middle of its check, **When** Raman runs `radar check auto off`, **Then** no new call
   starts, **And** the run does not turn the check on again (D4).
6. **Given** any state, **When** Raman runs `radar schedule status`, **Then** it has one "Automatic check" line (D9).

---

### User Story 3 - A failed check does not harm the reports (Priority: P1)

Claude Code is signed out for three days. The fetch, the digest and the report go on. The report says what is wrong, and
the radar makes few calls until it works again.

**Why this priority**: The reports are the value of features 1 to 4.

**Independent Test**: Do a series of scheduled runs with a fake runner that fails, then works.

**Acceptance Scenarios**:

1. **Given** Claude Code is signed out, **When** the first 2 calls fail, **Then** the check stops, the run sends its
   report with the normal result, no failure alert goes out, **And** the report says when the next try is (D7).
2. **Given** scenario 1 at 14:00, **When** the runs from 15:00 to 19:00 start, **Then** they make no call. The run at
   20:00 makes one call, and if it fails, waits 6 hours again (D7).
3. **Given** the waiting time is over and Claude Code works, **When** the run checks, **Then** it goes on normally and
   the failure text is gone from the report and the status.
4. **Given** one waiting posting whose call always fails, **When** 5 runs start on one day, **Then** it gets one call
   that day (D7).
5. **Given** 20 waiting postings and calls that take 60 seconds each, **When** 10 minutes have passed, **Then** no new
   call starts, the digest goes out, **And** the next run continues (D6).
6. **Given** a rubric that cannot be read, a failed database query in the check, or a full disk, **When** the run
   reaches the check, **Then** the check ends and the run goes on to its next step (D7).
7. **Given** the run crashes after its 5th call today, **When** the next run starts, **Then** the count is 5, or 6 if
   the crash came before the next call started, **And** the saved verdicts are kept (D3).

---

### User Story 4 - The manual check and the automatic check do not collide (Priority: P2)

**Why this priority**: Raman can start `radar check` at any time, also at a full hour.

**Independent Test**: Hold the check lock, then do a scheduled run. Then the opposite.

**Acceptance Scenarios**:

1. **Given** `radar check`, `label` or `eval` is open, also for more than 2 hours, **When** a run reaches the check,
   **Then** it makes no call, the digest goes out, **And** the report says that a manual check is open (D8).
2. **Given** the automatic check is in progress, **When** Raman starts `radar check`, **Then** it says "a check is
   running" and exits, as it does today.
3. **Given** a posting that Raman answered, **When** any later run checks, **Then** the verdict stays his (D8).

---

### Edge Cases

- **The run passes midnight**: all its calls count for the day on which the run started. The next run starts a new day.
- **The clock or the time zone changes**: a different local day starts a new count. A failure time in the future counts
  as expired, as in `failureAlertDue`.
- **The state file is deleted by hand**: the count of that day is lost. This is the only way past 30 calls. The file is
  written atomically, so a crash does not cause it.
- **The Mac sleeps in the middle of a call**: that call can fail by its timeout. The time limit uses the wall clock, so
  the check ends soon after wake.
- **All fetches fail** (no network): the run fails before the check, as today, and makes no call.
- **Nothing waits**: the check makes no call and needs no working sign-in.
- **`radar schedule off`**: no run, so no check. The switch keeps its value, and the status shows both lines.
- **Claude Code moves to another folder**: calls fail by D7. `radar check auto on` finds the new folder.
- **New labels after a change of instructions or model**: D10 stops the automatic check, so new postings stay unchecked
  and `radar check label` can offer them. With 0 to 7 fitting titles per day, 30 labels can take some days (005 D13).

## Decisions

Raman decided three points on 2026-12-28: the check may start on its own, there is a daily maximum, and he sees this
spec before any code. The decisions below come from P1 to P9 and the spec lane. All are dated 2026-12-28 and wait for
the spec gate. Each "Test" names the acceptance scenario (S) that shows it.

**D1. The check is a step of the hourly run, after the scoring and before the Notion read and the digest (P1).**
`radar fetch` never starts it.
_Why_: the posting then goes out in the same run with a score and a fresh applied note. Discovery comes after the
report, as today. _Test_: S1.1.

**D2. It takes the postings that 005 D12 selects as new and that the title rule passed (P2).** This includes
the 30-day limit, unclear locations and baseline postings that were never sent. It uses `listNewToCheck` and leaves out
rows with a `roleReason`.
_Why_: one selection for both checks. All titles would be up to 141 postings a day. Fitting titles are 0 to 7, with one
day of 23. _Test_: S1.2.

**D3. At most 30 calls per local day, newest posting first (P3).** The key `autoCheck` in `state.json` holds the local
day and the count. The day is that of the run start. Each call counts, also a failed one, and the count is written
before the call starts. If it cannot be written, there is no call. Manual checks, evals and the test call of D5 do not
count: Raman confirms each of them. The number is a constant in the code, not a setting.
_Why_: a crash can then only make the count too high. Only the holder of the run lock writes `state.json`, so no
second process changes the count. _Test_: S1.4, S3.7, and a new day that starts at 0.

**D4. Off by default. The switch is its own file, `check/auto.json` in the state folder (P4).** `radar check auto on`
writes it after D5. `radar check auto off` deletes it, with no question and no lock. The check reads it at the start
and before each call. A call already in progress ends, and its verdict is saved. The run never writes this file.
_Why_: a run reads `state.json`, works, and writes it back later. A switch in that file could be turned on again by a
run that started before the "off". _Test_: S2.1, S2.5.

**D5. Switch-on proves the call from launchd.** launchd gives a job a short PATH without `~/.local/bin`, where `claude`
is now. A call from the terminal proves neither this PATH nor access to the sign-in. `radar check auto on` needs a
terminal, takes the check lock, and does these steps:

1. It tests that the hourly agent is installed, that the rubric and the facts can be read, that the eval passed (D10),
   that a first manual check was done, and that `claude` is in the PATH of the terminal. Each failure names its fix.
2. It prints what goes to Anthropic (the whole rubric, the number of facts, the posting text), when, the daily maximum,
   how many postings wait now, and the command that turns it off. It asks y / n.
3. It starts a temporary launchd job in the same user session, with its own label and a plist outside `LaunchAgents`.
   The job makes one call with the same function, model and environment rule as a real check. Its input is
   `examples/rubric.example.md`, an invented fact and an invented posting. It writes only a result code to the check
   folder. The command deletes an old result first, waits at most 150 seconds, and always removes the job.
4. Only when the answer has a usable shape does it write the switch, with the time and the folder of `claude`. Real
   checks and the job put this folder first in the PATH that `claude` gets. No other environment variable is added.

If step 3 fails, Raman sees one of these texts, and the switch does not change:

- "launchd could not start the test job"
- "claude did not answer from launchd: not signed in there, limit reached, or no network. Run `claude` once by hand."
- "claude answered in a wrong shape"
- "no result in 150 seconds"

_Why_: a test in the real environment replaces guesses about PATH and the sign-in. The folder, not the file version, is
stored, so an update of Claude Code in place keeps working. The first manual check must exist because it changes what a
digest holds (005 D4). That start stays Raman's. _Limit_: the test proves this moment only. A later sign-out is D7.
_Test_: S2.2, S2.3, and one test of the full arguments, input and environment. By hand: one real switch-on on the Mac.

**D6. Two time limits keep the run safe.** No call starts later than 10 minutes after the check began, or later than 30
minutes after the run started. One call takes at most 120 seconds, so the check delays the report by at most about 12
minutes and ends at most about 32 minutes into the run. What is left waits for the next run.
_Why_: a run counts as stuck after 2 hours, and discovery stops its own work at 50 minutes into the run (`run.ts`). It
keeps about 18 minutes or more. After a slow fetch, the report matters more than the check. _Test_: S3.5, and a run
whose fetch took 31 minutes makes no call.

**D7. A failed check never fails the run, and a long failure costs few calls (P7).**

- An error in the step is caught. Later steps run, the run result does not change, and there is no failure alert.
- 005 D17 defines a failed call. The count of failed calls in a row is kept in `autoCheck` and continues over runs and
  days. At 2 or more, the check stops and makes no call for 6 hours after the last failure. Then it tries again, and one
  more failure stops it for 6 more hours. An answer sets the count to 0.
- A posting whose call failed gets no other automatic call on that local day.
- A new successful `radar check auto on` ends the waiting time and clears the postings that failed. The daily count
  stays. A manual check does not touch this state.

_Why_: with one waiting posting per run, "two in a row" inside one run would never happen, and a signed-out Mac would
look healthy. An always-failing posting would otherwise use 24 of the 30 calls, or stop the check for all others each
time. After the first 2 calls, a long outage costs at most 4 calls a day. _Test_: S3.1 to S3.4, S3.6.

**D8. The automatic check takes the check lock of 005 D18 and decides only unchecked postings (P5, P9).** If the lock is
busy or stuck, it skips this run. It releases the lock before the digest. A dead holder is taken over by
`acquireLock`. It never rechecks a rejected posting and never asks. `radar check`, `label` and `eval` do not change.
_Why_: one lock means that a posting cannot be in two checks at once, so it cannot get two verdicts. As a second guard,
`saveCheckVerdict` never changes a verdict from Raman or an unsure one. A prompt that Raman leaves open blocks the
automatic check, so the report says it. _Test_: S1.5, S4.1 to S4.3.

**D9. The report and the status say the state in fixed words (P6).** When the switch is on, the hourly summary gets two
lines after "not checked by experience": `automatic check: <state>` and `waiting for your answer: <U>`, also when U is 0. U is the
number of open questions of 005 D19. The states are:

- `ok, <K> of 30 calls today`, with `, last call failed` when it did
- `stopped after failed calls, next try after <HH:MM>, <K> of 30 calls today`
- `waits, a manual check is open`
- `blocked, run radar check eval`
- `blocked, the rubric or the facts cannot be read`
- `failed in this run`

The words `, rubric or facts changed since the eval` are added when that is so. `radar schedule status` shows
`Automatic check: off`, or `on` with the last state and its time. No error text of Claude Code is stored or shown. There
is no separate message: during a long failure, the line is a part of the report that comes each hour anyway. When the
switch is off, the summary is as before.
_Why_: Raman sees the failure where he looks already. With `HOURLY_SUMMARY=0` only the status shows it (OP4).
_Test_: S2.6, S3.1, S3.3, and one text test per state.

**D10. No passed eval for the current instructions and model means no automatic call.** This is the rule of 005 D13,
tested in every run and at switch-on. A missing or failed eval blocks in the same way. A changed rubric or fact file
does not block, as in the manual check, but the report says it (OP3). An eval has no expiry date.
_Why_: no person looks at each verdict, so the bar cannot be lower than for the manual check. The eval of 2026-12-22
passed with 32 of 35. _Test_: S2.4, and a run with each of the three eval states.

**D11. What is sent does not change (P8), and the worst case of a hostile posting is accepted.** The call is that of 005
D16: the rubric, the facts of `loadFacts`, one posting, no tools. A hostile text can:

- get its own verdict "fits", and put up to 120 characters of its choice in the reason. It then reaches Telegram. The
  filter of 005 D20 hides reasons with "://", "www.", "@" or a private marker. A bare domain passes, but a job title can
  hold one today too.
- make the model put facts about Raman in the reason. This goes only to his own database and Telegram. The company
  gets nothing back: the model cannot open a link, and the link in the digest is that of the posting.
- use up calls. A company that publishes many postings with fitting titles can fill the 30 calls of each day, and the
  others wait. The count N shows it, and a manual check has no maximum.

It cannot change the verdict of another posting, run a command, read a file or reach a third party.
_Why_: "fits" from a manual check also goes out with no person reading it first. The new part is that it happens
without Raman at the Mac, and the daily maximum limits that. _Test_: the call test of 005 FR-014 also covers the
automatic path.

**D12. The first switch-on has no special rule.** The waiting postings (about 30 now) are checked newest first, within
D3 and D6. The command shows their number before the question (D5). The first digests can be larger and can hold
postings up to 30 days old, each with its age.
_Why_: Raman wants these checked too. To see them first, he can run `radar check` before the switch-on.
_Test_: 30 waiting postings and calls of 60 seconds are done over several runs, with no posting sent twice.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: With the switch on, a scheduled run MUST check postings as in D1, D2, D3 and D6. With the switch off, it
  MUST make no call.
- **FR-002**: `radar check auto on` and `radar check auto off` MUST follow D4 and D5. There MUST be no option that skips
  the question or the test call.
- **FR-003**: The daily count MUST never allow a 31st automatic call on one local day while the state file exists.
- **FR-004**: The step MUST save each verdict at once, in its own transaction, and MUST follow D8.
- **FR-005**: No result of the step may change the result of the run, stop a later step or send an own message (D7).
- **FR-006**: The summary and the status MUST follow D9, with fixed words, numbers and times only.
- **FR-007**: The step MUST make no call without a passed eval (D10).
- **FR-008**: The input, the arguments and the environment of a call MUST be those of 005 D16, with the one PATH change
  of D5.
- **FR-009**: No test may start `claude` or `launchctl`.

### What this feature reuses

`listNewToCheck`, `listOpenQuestions`, `readCheckRecord`, `loadCheckInput`, `buildInput`, `callClaude`, `callEach` (it
gets a stop test before each call), `saveCheckVerdict`, `acquireLock`, `readState` and `writeState`. No migration and no
new dependency.

### Key Entities

- **Switch** (`check/auto.json`, new): the time of the switch-on and the folder of `claude`. The file exists only when
  the check is on.
- **Automatic check state** (`autoCheck` in `state.json`, new): the local day, the calls, the postings that failed that
  day, the failed calls in a row, the time of the last failure, and the last state with its time.

### Components and data

```mermaid
flowchart LR
  raman(["Raman<br/>terminal"])
  subgraph run["hourly run (run lock)"]
    fetchstep["fetch, scoring"]
    auto["automatic check<br/>10 min, 30 calls a day<br/>(check lock)"]
    digest["Notion read,<br/>digest and summary"]
    disc["discovery"]
  end
  onoff["radar check auto on / off"]
  testjob["temporary launchd job<br/>one call, invented data"]
  manual["radar check<br/>(same check lock)"]
  switch[("check/auto.json<br/>switch")]
  state[("state.json<br/>autoCheck: day, calls, failures")]
  db[("database<br/>postings, eval")]
  files[("rubric.md,<br/>facts")]
  claude["claude -p<br/>no tools"]
  anthropic["Anthropic"]
  tg["Telegram"]

  raman --> onoff
  raman --> manual
  onoff --> testjob
  testjob --> claude
  testjob -->|result code| onoff
  onoff -->|only after a good test| switch
  fetchstep --> auto
  auto --> digest
  digest --> disc
  switch -->|read before each call| auto
  auto <-->|count before each call| state
  db -->|new, fitting title, passed eval| auto
  auto -->|verdict and reason| db
  files --> auto
  files --> manual
  auto --> claude
  manual --> claude
  claude --> anthropic
  manual <--> db
  db --> digest
  state --> digest
  digest --> tg
```

## Constitution Check

- **I, II**: each decision names its test. Instructions, model and threshold do not change, so no new labels are needed.
- **III**: holds. D11 gives the worst case.
- **IV**: needs amendment 4.0.0, which is in the same branch and waits for Raman (OP1).
- **V**: the plan splits the work. A possible order: the step with its limits and state, the report and status lines,
  the switch with its test call, the documents. The step has no effect until the switch exists.
- **VII to X**: the step takes `Db` and `withTransaction` as the run does. No new SQL and no migration.
- **What Must Not Change**: all items hold. The new commands are an addition (item 8).

## Changes to Earlier Specs

After the spec gate, a dated line goes to each changed rule, as before.

**Spec 005:**

- **D3, D5, summary, story 3 scenario 3, SC-004, and the first item of "Out of Scope"**: a scheduled run can now start a
  check, when the switch is on. The first check still starts only from the terminal.
- **D13**: its eval rule also blocks the automatic check (D10).
- **D16**: the PATH of the call starts with the stored folder of `claude`, in the automatic check only (D5).
- **D17**: in the automatic check, failed calls in a row count over runs, with a wait of 6 hours (D7).
- **D18**: "every check asks first and needs a terminal" is now true for manual checks. The automatic one has one
  question, at switch-on. The lock rule stays for both.
- **D21 and FR-010**: two more summary lines when the switch is on (D9).
- **FR-001**: one more command, `radar check auto on|off`.
- **Unchanged**: D2, D6, D10 to D12, D14, D15, D19, D20 and the data of B4. D12 is used in part (D2 here).

**Others:** spec 004 D8, FR-003 and `contracts/messages.md` get the lines of D9. In spec 001, the report can come up to
about 12 minutes later. The hourly agent of its D15 does not change.

## Out of Scope

Notion fields for applications, new sources, a user interface, a message for each unsure posting, an automatic recheck
after a change of rubric or facts, a setting for the daily maximum, and a limit per company.

## Open Points

- **OP1. The amendment of principle IV, and `CLAUDE.md`.** `CLAUDE.md` wins for principle IV and still says "which only I
  start". This lane may not change it. Recommendation: approve 4.0.0, and in the same merge replace "which only I start"
  in `CLAUDE.md` with: "which I start, or which the hourly run starts for new postings after I turned it on with
  `radar check auto on`, at most 30 calls per local day". The code lane then updates `README.md`.
- **OP2. The numbers**: 30 calls a day, 10 minutes per run, 6 hours after a failure. Recommendation: keep them. 30 covers
  the busiest day of the last 21 (23).
- **OP3. A changed rubric or fact file.** New text then goes out with no new question. (a) Go on and say it in the
  report. (b) Stop until Raman runs `radar check auto on` again. Recommendation: (a). The evidence base changes often,
  and Raman agreed to no question each time. He must read `radar facts` after he adds a fact, as in the 005 setup.
- **OP4. `HOURLY_SUMMARY=0` hides a failure.** No posting then goes out and no message says why. Recommendation: accept
  it, because the summary is on by default and `radar schedule status` shows the failure.
- **OP5. The waiting postings at the first switch-on.** Recommendation: check them all (D12).
- **OP6. P1 to P9 and the new decisions.** Recommendation: approve D1 to D12 as written. No proposal was rejected. D7
  adds the 6 hours, and D5 adds the test from launchd.

## Success Criteria _(mandatory)_

- **SC-001**: In the first 4 weeks with the switch on, the median time from first seen to alerted is below 1 day
  (`radar lag`). Now it is 4.0 days.
- **SC-002**: No local day has more than 30 automatic calls (tests).
- **SC-003**: Each scheduled run sends its report, whatever the check does, and the check adds at most about 12 minutes
  (tests).
- **SC-004**: No posting gets two verdicts from two checks at once, and no answer of Raman changes (tests).
- **SC-005**: With the switch off, no run makes a call and each message is the same as before (tests).
- **SC-006**: In 24 hours of failed calls, at most 6 calls are made, and no message is sent beyond the reports of that
  day (tests).

## Assumptions

- A launchd job in the user session can use the sign-in of Claude Code while Raman is logged in. This was not tested in
  this lane. D5 tests it on the Mac before anything is turned on.
- launchd accepts a plist outside `LaunchAgents` for a temporary job. The plan checks this first.
- The normal length of one call is not known here. If 10 minutes are too short for 30 calls, the rest runs an hour later.
- The automatic calls use the same subscription limit as Raman's other work with Claude Code.
