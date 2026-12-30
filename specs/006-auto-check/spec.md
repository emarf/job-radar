# Feature Specification: Automatic experience check

**Feature Branch**: `spec/auto-check`

**Created**: 2026-12-28

**Status**: Approved by Raman on 2026-12-28 (spec gate)

**Input**: On 2026-12-28 Raman agreed to change constitution IV. The experience check may start on its own for new
postings, with a daily maximum. The grill notes hold nine proposed defaults, P1 to P9.

## Summary

The experience check of [spec 005](../005-experience-fit/spec.md) runs only when Raman starts it. Since the first check,
a digest holds only postings that the check or Raman found good. So a good posting waits until he starts a check: over
the last 21 days, the median from first seen to alerted was 4.0 days (7 days of data, 10 postings).

With this feature the hourly run checks new postings with a fitting title before it makes the digest. A posting that
fits goes out in the same run. The rubric, the facts and the posting text then go to Anthropic with no question each
time. Raman turns this on with one command, and the next hourly report shows if the calls work. The hourly run makes at
most 30 calls per local day. The manual `radar check` does not change.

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

Raman runs `radar check auto on`. The command says what will be sent, asks for a yes, and turns the check on.
`radar check auto off` turns it off.

**Why this priority**: Without the switch, data would go out with no consent.

**Independent Test**: Run the commands with a scripted terminal and a temporary state folder, then do scheduled runs.

**Acceptance Scenarios**:

1. **Given** the feature is installed and Raman did nothing, **When** scheduled runs start, **Then** they make no call,
   and the messages are the same as before this feature (D4).
2. **Given** all conditions of D5 hold, **When** Raman answers "y", **Then** the check is on, with no call made. With "n"
   or a closed input, nothing changes (D5).
3. **Given** the check is on and `claude` is not in the PATH of the run, **When** a run checks, **Then** the call gets a
   PATH that starts with the stored folder of `claude` (D5).
4. **Given** the eval did not pass or is missing, **When** Raman runs `radar check auto on`, **Then** the check stays
   off and the command says to run `radar check eval` (D10).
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
2. **Given** the second failure of scenario 1 at 14:03, **When** the runs from 15:00 to 19:00 start, **Then** they make
   no call. The first run that reaches the check at 20:03 or later makes one call. If it fails, the check waits 6 hours
   again (D7).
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
8. **Given** the check is on and its count file is missing or broken, **When** a run reaches the check, **Then** it makes
   no call, **And** the report says to run `radar check auto on` again (D3).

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

- **The run passes midnight**: a call counts for the local day on which it starts, so the count starts again at 0 in the
  middle of the run.
- **The clock or the time zone changes**: only a later day starts a new count. On an earlier day the old count goes on,
  so a day that comes twice does not get 30 more calls. After a clock that was wrong by many days, the check can stay at
  its maximum. `radar check auto on` corrects the stored day. A failure time in the future counts as expired, as in
  `failureAlertDue`. A clock that moves back during a run can make the time limits of D6 longer, but not the maximum.
- **`state.json` is missing or broken**: no effect on the count, which has its own file (D3).
- **The Mac sleeps in the middle of a call**: the call can still answer after wake, or fail by its timeout. The time
  limits use the wall clock, so after a long sleep no new call starts.
- **The run crashes or is killed in the middle of a call**: the call is counted and its answer is lost. The next run takes
  over the check lock of the dead process and can check the posting again.
- **A posting gets an owner answer during its call**: not possible. The answers of `radar check` and `radar check label`
  need the check lock. `radar label` and the MCP tool set only a label.
- **A posting closes during its call**: not possible by a fetch, because the run holds the run lock. When Raman removes
  its company at that moment, the verdict is saved and the digest leaves the posting out, as today.
- **All fetches fail** (no network): the run fails before the check, as today, and makes no call.
- **Nothing waits**: the check makes no call, so a sign-in that does not work stays unseen until the next posting.
- **`radar schedule off`**: no run, so no check. The switch keeps its value, and the status shows both lines.
- **Claude Code moves to another folder**: calls fail by D7. `radar check auto on` stores the new folder.
- **New labels after a change of instructions or model**: D10 stops the automatic check, so new postings stay unchecked
  and `radar check label` can offer them. With 0 to 7 fitting titles per day, 30 labels can take some days (005 D13).

## Decisions

Raman decided three points on 2026-12-28: the check may start on its own, there is a daily maximum, and he sees this
spec before any code. The decisions below come from P1 to P9 and the spec lane. All are dated 2026-12-28. Raman approved
them at the spec gate on 2026-12-28. Each "Test" names the acceptance scenario (S) that shows it. On 2026-12-30 Raman
answered the critic of this spec. D3, D5, D7 and D9 hold those answers.

**D1. The check is a step of the hourly run, after the scoring and before the Notion read and the digest (P1).**
`radar fetch` never starts it.
_Why_: the posting then goes out in the same run with a score and a fresh applied note. Discovery comes after the
report, as today. _Test_: S1.1.

**D2. It takes the postings that 005 D12 selects as new and that the title rule passed (P2).** This includes
the 30-day limit, unclear locations and baseline postings that were never sent. It uses `listNewToCheck` and leaves out
rows with a `roleReason`. It selects after it has the check lock (D8).
_Why_: one selection for both checks. All titles would be up to 141 postings a day. Fitting titles are 0 to 7, with one
day of 23. _Test_: S1.2.

**D3. At most 30 calls per local day, newest posting first (P3).** The file `check/auto-state.json` in the state folder
holds the local day and the count. The day is that of the start of each call, and only a later day starts a new count.
Each call counts, also a failed one. The count is written and flushed to disk before the call starts. If it cannot be
written, there is no call. If the file is missing or broken while the switch is on, there is no call until Raman runs
`radar check auto on` again. The run writes nothing then, and the status says that the check is blocked (D9). Manual
checks and evals do not count: Raman confirms each of them. The number is a constant in the code, not a setting.
_Why_: a crash can then only make the count too high, and a lost count stops the calls. `state.json` is not safe for
this: `readState` gives an empty state for a missing or broken file, so the count would start again at 0. Only the
holder of the check lock writes the count file, so no second process changes the count. _Test_: S1.4, S3.7, S3.8, a
later day that starts at 0, an earlier day that does not, a run that passes midnight, and a status with a missing and
with a broken count file that writes nothing.

**D4. Off by default. The switch is its own file, `check/auto.json` in the state folder (P4).** `radar check auto on`
writes it after D5. `radar check auto off` deletes it, with no question, no terminal and no lock. It keeps the count
file, so off and on again on the same day does not give 30 more calls. The check reads the switch at the start and before
each call. A missing or broken switch means off. A call already in progress ends, and its verdict is saved. The run never
writes the switch.
_Why_: a run that wrote the switch back could turn the check on again after the "off". _Test_: S2.1, S2.5, a broken
switch, and off and on again after 30 calls.

**D5. What `radar check auto on` does.** It needs a terminal, takes the check lock, and makes no call:

1. It tests that `rubric.md` and the facts of `profile.yaml` can be read, that the eval passed (D10), that a first manual
   check was done, and that `claude` is in the PATH of the terminal. Each failure names its fix and changes nothing.
2. It prints what goes to Anthropic (the whole rubric, the number of facts, the posting text), when, the daily maximum,
   how many postings wait now, and the command that turns it off. It asks y / n.
3. After "y" it writes the count file, then the switch. A count file that can be read keeps its count. Its failures are
   cleared (D7), its stored state is cleared (D9), and a stored day more than one day after today becomes today. Without
   such a file, the count starts at 0.
4. It says that the next hourly report shows if the calls work.

The switch holds the folder in which the PATH found `claude`, not the target of the link there. The automatic check puts
this folder first in the PATH that `claude` gets. No other environment variable is added.
_Why_: launchd gives a job a short PATH without `~/.local/bin`, where `claude` is now. The folder of the link stays the
same after an update of Claude Code. The first manual check must exist because it changes what a digest holds (005 D4).
That start stays Raman's. There is no test call from a temporary launchd job. The first hourly run makes the same proof
in the real job when a posting waits, a failed call does no harm (D7), and the report shows it. A temporary job would
need its own command, plist, result file and cleanup after a crash. _Test_: S2.2 to S2.4, one test per failure of step
1, a switch-on that clears the stored state, and one test of the full arguments, input and environment. By hand: the
first report after the real switch-on shows at least 1 call and no failed call.

**D6. Two time limits keep the run safe.** No call starts later than 10 minutes after the check began, or later than 30
minutes after the run started. One call takes at most 120 seconds, so the check delays the report by at most about 12
minutes and ends at most about 32 minutes into the run. What is left waits for the next run.
_Why_: a run counts as stuck after 2 hours, and discovery stops its own work at 50 minutes into the run (`run.ts`). It
keeps about 18 minutes or more. After a slow fetch, the report matters more than the check. _Test_: S3.5, and a run
whose fetch took 31 minutes makes no call.

**D7. A failed check never fails the run, and a long failure costs few calls (P7).**

- An error in the step is caught. Later steps run, the run result does not change, and there is no failure alert.
- 005 D17 defines a failed call. An answer whose verdict cannot be saved is a failed call too: it counts as one more
  failure in a row with its time, and its posting fails for that day. The step then ends this run with `failed in this
run`.
- The count of failed calls in a row is kept in the count file and continues over runs and days. At 2 or more, the check
  stops and makes no call for 6 hours after the last failure. Then it tries again, and one more failure stops it for 6
  more hours. Only an answer with a saved verdict sets the count to 0.
- A posting whose call failed gets no other automatic call on that local day.
- A new `radar check auto on` ends the waiting time and clears the postings that failed. The daily count stays. A
  manual check does not touch this state.

_Why_: with one waiting posting per run, "two in a row" inside one run would never happen, and a signed-out Mac would
look healthy. An always-failing posting would otherwise use 24 of the 30 calls, or stop the check for all others each
time. After the first 2 calls, a long outage costs at most 4 calls a day. _Test_: S3.1 to S3.4, S3.6, and with a save
that fails: the posting does not go out again that day, two save errors in a row stop the check, and a save error after
a failed call is the second failure.

**D8. The automatic check takes the check lock of 005 D18 and decides only unchecked postings (P5, P9).** If the lock
is busy or stuck, it skips this run and writes nothing. It releases the lock before the digest. A dead holder is taken
over by `acquireLock`. It never rechecks a rejected posting and never asks. `radar check`, `label` and `eval` do not
change.
_Why_: one lock means that a posting cannot be in two checks at once, so it cannot get two verdicts. As a second
guard, `saveCheckVerdict` changes no verdict from Raman, no unsure one and no "fits". A prompt that Raman leaves open
blocks the automatic check, so the report says it. _Test_: S1.5, S4.1 to S4.3.

**D9. The report and the status say the state in fixed words (P6).** When the switch is on, the hourly summary gets two
lines after "not checked by experience": `automatic check: <state>` and `waiting for your answer: <U>`, also
when U is 0. U is the number of open questions of 005 D19. The states are:

- `ok, <K> of 30 calls today`, with `, last call failed` when it did
- `stopped after failed calls, next try after <HH:MM>, <K> of 30 calls today`
- `stopped after failed calls, next try when a posting waits` (2 or more failures in a row, the 6 hours are over, and no
  call was made)
- `waits, a manual check is open`
- `blocked, run radar check eval`
- `blocked, the rubric or the facts cannot be read`
- `blocked, run radar check auto on again` (no usable count file, D3)
- `failed in this run`

When more than one state applies, the first in this order wins, also when nothing waits: the check lock, the count file,
the eval, the rubric and the facts, the failure wait, `ok`. `failed in this run` is for an error in the step.

The words `, rubric or facts changed since the eval` are added when that is so. `radar schedule status` shows `Automatic
check: off`, or `on` with the last stored state and its time. With the switch on and no usable count file, it shows `on,
blocked, run radar check auto on again`: no run can store that state. With a usable count file and no stored state, it
shows `on, no run yet`. A run that found the check lock busy stores no state, so only its report says it. No error text
of Claude Code is stored or shown. There is no separate message: during a long failure, the line is a part of the report
that comes each hour anyway. If the switch is off at the time of the summary, the summary is as before.
_Why_: Raman sees the failure where he looks already. With `HOURLY_SUMMARY=0` or without Telegram, only the status shows
it (OP4). _Test_: S2.6, S3.1, S3.3, S3.8, one text test per state, the state after a wait that is over with no call, and
the status with a missing count file, a broken one, and no stored state.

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
- **FR-002**: `radar check auto on` and `radar check auto off` MUST follow D4 and D5. There MUST be no option that
  skips the question.
- **FR-003**: The daily count MUST never allow a 31st automatic call on one local day. The one exception: Raman
  deletes the count file by hand and confirms `radar check auto on` again.
- **FR-004**: The step MUST save each verdict at once, in its own transaction, and MUST follow D8.
- **FR-005**: No result of the step may change the result of the run, stop a later step or send an own message (D7).
- **FR-006**: The summary and the status MUST follow D9, with fixed words, numbers and times only.
- **FR-007**: The step MUST make no call without a passed eval (D10).
- **FR-008**: The input, the arguments and the environment of a call MUST be those of 005 D16, with the one PATH change
  of D5.
- **FR-009**: No test may start `claude` or `launchctl`.

### What this feature reuses

`listNewToCheck`, `listOpenQuestions`, `readCheckRecord`, `loadCheckInput`, `buildInput`, `callClaude`, `callEach` (it
gets a stop test before each call), `saveCheckVerdict`, `withCheckLock` (for `auto on`), `acquireLock` and
`releaseLock` (for the run). No migration and no new dependency.

### Key Entities

- **Switch** (`check/auto.json`, new): the folder of `claude`. The file exists only when the check is on.
- **Count file** (`check/auto-state.json`, new): the local day, the calls, the postings that failed that day, the failed
  calls in a row, the time of the last failure, and the last state with its time. It holds no posting text and no error
  text.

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
  manual["radar check<br/>(same check lock)"]
  switch[("check/auto.json<br/>switch")]
  state[("check/auto-state.json<br/>day, calls, failures")]
  db[("database<br/>postings, eval")]
  files[("rubric.md,<br/>facts")]
  claude["claude -p<br/>no tools"]
  anthropic["Anthropic"]
  tg["Telegram"]

  raman --> onoff
  raman --> manual
  onoff -->|on: after a yes, off: delete| switch
  onoff -->|on: clear failures| state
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
- **IV**: needs amendment 4.0.0, which is in the same branch. Raman approved it on 2026-12-28 (OP1).
- **V**: the plan splits the work. A possible order: the step with its limits and state, the report and status lines,
  the switch commands, the documents. The step has no effect until the switch exists.
- **VII to X**: the step takes `Db` and `withTransaction` as the run does. No new SQL and no migration.
- **What Must Not Change**: all items hold. The new commands are an addition (item 8).

## Changes to Earlier Specs

After the spec gate, a dated line goes to each changed rule, as before.

**Spec 005:**

- **D3, D5, summary, story 3 scenario 3, SC-004, and the first item of "Out of Scope"**: a scheduled run can now start a
  check, when the switch is on. The first check still starts only from the terminal.
- **D10, D19**: the automatic check asks nothing. Its questions wait for the next `radar check` (D9).
- **D13**: its eval rule also blocks the automatic check (D10).
- **D16**: the PATH of the call starts with the stored folder of `claude`, in the automatic check only (D5).
- **D17**: in the automatic check, failed calls in a row count over runs, with a wait of 6 hours (D7).
- **D18**: "every check asks first and needs a terminal" is now true for manual checks. The automatic one has one
  question, at switch-on. The lock rule stays for both.
- **D21 and FR-010**: two more summary lines when the switch is on (D9).
- **FR-001**: one more command, `radar check auto on|off`.
- **FR-002**: its order holds for the manual check. The automatic one follows D2 to D8 here.
- **B2 and FR-014**: hold. After a stop, a later run continues, and tests use the same fakes.
- **Unchanged**: D2, D6, D11, D12, D14, D15, D20 and the data of B4. D12 is used in part (D2 here).

**Others:** spec 004 D8, FR-003 and `contracts/messages.md` get the lines of D9. In spec 001, the report can come up to
about 12 minutes later. The hourly agent of its D15 does not change.

## Out of Scope

Notion fields for applications, new sources, a user interface, a message for each unsure posting, an automatic recheck
after a change of rubric or facts, a setting for the daily maximum, and a limit per company.

## Open Points

Raman resolved all open points at the spec gate on 2026-12-28, each as recommended. No point is open.

- **OP1. The amendment of principle IV, and `CLAUDE.md`.** `CLAUDE.md` wins for principle IV and still says "which only I
  start". This lane may not change it. Recommendation: approve 4.0.0, and in the same merge replace "which only I start"
  in `CLAUDE.md` with: "which I start, or which the hourly run starts for new postings (never the eval) after I turned it
  on with `radar check auto on`, at most 30 calls per local day". The code lane then updates `README.md` and
  `docs/BRIEF.md`, which say the same as the old rule.
  _Resolved 2026-12-28, Raman: as recommended._
- **OP2. The numbers**: 30 calls a day, 10 minutes per run, 6 hours after a failure. Recommendation: keep them. 30 covers
  the busiest day of the last 21 (23).
  _Resolved 2026-12-28, Raman: as recommended._
- **OP3. A changed rubric or fact file.** New text then goes out with no new question. (a) Go on and say it in the
  report. (b) Stop until Raman runs `radar check auto on` again. Recommendation: (a). The evidence base changes often,
  and Raman agreed to no question each time. He must read `radar facts` after he adds a fact, as in the 005 setup.
  _Resolved 2026-12-28, Raman: as recommended._
- **OP4. `HOURLY_SUMMARY=0`, or no Telegram, hides a failure.** No posting then goes out and no message says why.
  Recommendation: accept it, because the summary is on by default and `radar schedule status` shows the failure.
  _Resolved 2026-12-28, Raman: as recommended._
- **OP5. The waiting postings at the first switch-on.** Recommendation: check them all (D12).
  _Resolved 2026-12-28, Raman: as recommended._
- **OP6. P1 to P9 and the new decisions.** Recommendation: approve D1 to D12 as written. No proposal was rejected. D7
  adds the 6 hours. The review removed the test call from a temporary launchd job (D5): the first hourly run proves the
  same.
  _Resolved 2026-12-28, Raman: as recommended._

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
  this lane. The first hourly run after the switch-on shows it. If it is false, the calls fail by D7, the report says it,
  and the feature needs another way to sign in.
- The normal length of one call is not known here. If 10 minutes are too short for 30 calls, the rest runs an hour later.
- The automatic calls use the same subscription limit as Raman's other work with Claude Code.
