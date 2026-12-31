# Feature Specification: Apply early

**Feature Branch**: `spec/apply-early`

**Created**: 2026-12-17

**Status**: Draft

**Input**: User description: "apply-early: scheduled hourly fetch on the Mac with launchd, digest alerts (macOS
notification + Telegram) for new ok postings, failure alerts, lag measurement (radar lag)."

## Summary

Today the radar fetches only when Raman runs `pnpm radar fetch` by hand, and nothing tells him that a new
posting appeared. The time from publication to the moment he sees a posting is the time since his last manual
fetch. This feature runs the fetch every hour on the Mac. After each run, it sends one digest of the new `ok`
postings to a macOS notification and to a Telegram chat. It alerts him when the schedule fails. It also measures
the delay from publication to alert, so he can decide later whether an hourly schedule is enough.

This is the first of three features (D1). It changes no matching, no scoring and no sources.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Get one digest of new matching postings after each run (Priority: P1)

The radar fetches every active company, scores the new postings and sends Raman one digest. The digest lists each
new `ok` posting with its title, company, score, age and link, best score first. Raman sees it on the Mac and on
his phone, and applies while the posting is fresh.

**Why this priority**: This is the core value of the feature. Without the digest, a scheduled fetch only fills the
database, and Raman still has to look.

**Independent Test**: Start one scheduled run against a test database with fake ATS responses and fake channels.
Check the digest content, the order, and that `postings.alerted_at` is set for each posting in it.

**Acceptance Scenarios**:

1. **Given** a run finds three new open, non-baseline postings with verdict `ok` and one with verdict `unclear`,
   **When** the run sends the digest, **Then** the digest lists the three `ok` postings sorted by score, highest
   first, and leaves out the `unclear` one.
2. **Given** a digest was sent for posting #42, **When** the next run finds no new postings, **Then** the run sends
   no digest and no alert of any kind.
3. **Given** posting #42 was in a digest, **When** a later fetch finds that its content hash changed, **Then** no
   later digest lists #42 again.
4. **Given** Raman ran `radar fetch` by hand and it found posting #50 (`ok`), **When** the manual fetch ends,
   **Then** it sends no alert and prints the same output as today, **And** the next scheduled run lists #50 in its
   digest.
5. **Given** a digest with 4 postings, **When** the macOS notification appears, **Then** it shows the count (4) and
   the top posting, **And** a click on it opens a local list of all 4 postings with title, company, score, age and
   link. (Tests check what the fake notifier gets and the list file. The real click is a hand check, FR-013.)
6. **Given** a digest with 80 postings that do not fit in one Telegram message, **When** the run sends it to
   Telegram, **Then** Telegram gets one message with the top postings by score and a last line "and K more", where
   K is the number of postings left out.
7. **Given** a posting title contains `<b>`, `*bold*` or a line break, **When** the digest reaches Telegram,
   **Then** the title shows these characters as plain text on one line, with no formatting applied.

---

### User Story 2 - Turn the hourly schedule on and off, and see its state (Priority: P1)

Raman turns the schedule on once. After that, the radar runs every hour while the Mac is awake, and once after the
Mac wakes up if it slept through a run. He can turn the schedule off, and he can ask whether it is on and how the
last run went.

**Why this priority**: Without the schedule, the digest depends on Raman to start a run. The schedule and the
digest together make the minimum useful feature.

**Independent Test**: Run `radar schedule on`, `radar schedule status` and `radar schedule off` with the agent
folder pointed at a temporary directory. Check the agent definition that `on` writes and that `off` removes it.

**Acceptance Scenarios**:

1. **Given** the schedule is off, **When** Raman runs `radar schedule on`, **Then** a launchd agent exists in
   `~/Library/LaunchAgents` that starts a run every hour and starts a missed run after wake.
2. **Given** the schedule is on, **When** Raman runs `radar schedule off`, **Then** the agent is unloaded and its
   file is removed, and no more scheduled runs start.
3. **Given** the last run ended at 14:02 with an error, **When** Raman runs `radar schedule status`, **Then** it
   shows that the schedule is on, the last run time (14:02), its result with the error, and whether Telegram is on.
4. **Given** a scheduled run is still running, **When** the next scheduled run starts, **Then** the second run
   finds the first one and exits at once without fetching, scoring or sending anything.
   **And** when the first run started more than 2 hours ago and its process is still alive, **Then** the second
   run counts as a whole-run failure. It sends the failure alert "job-radar: a run has been stuck since 14:00" (D16).
   **And** when the process of the first run no longer exists, **Then** the second run takes the lock over and
   runs normally (D16).
5. **Given** the Mac slept from 01:00 to 08:00, **When** it wakes up, **Then** exactly one run starts, not seven.
   (Tests check the agent definition. The real sleep and wake is a hand check, see Assumptions.)

---

### User Story 3 - Know when the schedule stops working (Priority: P2)

When a whole run fails (the database is down, the network is down, the run crashes), Raman gets an alert on both
channels. While the failure goes on, he gets at most one more alert every 6 hours. When one company keeps failing,
the next digest names it in a footer line.

**Why this priority**: A silent schedule is the worst outcome (D7). Raman would trust a schedule that has stopped.

**Independent Test**: Start runs with the database unreachable, with every fake ATS failing, and with one fake
company failing three times. Check which alerts the fake channels get and when.

**Acceptance Scenarios**:

1. **Given** Docker is not running, **When** a scheduled run starts, **Then** the run does not start Docker, and
   both channels get one failure alert that says the database is not reachable and tells Raman to start it with
   `pnpm run db:up`.
2. **Given** a failure alert went out at 09:00 and runs keep failing, **When** runs fail at 10:00, 11:00 and 14:00,
   **Then** no more failure alerts go out, **And** a run that fails at 15:00 or later sends the next one.
3. **Given** company Acme failed in its last two fetches, **When** a scheduled run fails to fetch Acme, **Then** no
   alert goes out for Acme alone, **And** the next digest has a footer line that names Acme and its count of
   failed fetches in a row.
   _2026-12-31, [spec 007](../007-radar-health/spec.md) D1, D8: the health line replaces this footer. It names Acme after 24 hours without a good fetch and at
   least 3 errors._
4. **Given** Acme failed three fetches in a row and the run finds nothing new, **When** the run ends, **Then** no
   digest and no alert go out. The footer waits for the next digest.
   _2026-12-31, [spec 007](../007-radar-health/spec.md) D7: the hourly summary can have the health line. With the summary off, a due line waits for the next
   message._

---

### User Story 4 - Set up Telegram and test both channels (Priority: P2)

Raman puts a bot token and a chat id in `.env` and checks with one command that both channels work. Without them,
the radar still alerts on the Mac.

**Why this priority**: Telegram reaches him away from the Mac, but the Mac channel works alone.

**Independent Test**: Run `radar notify test` with and without the Telegram values in the environment, with fake
channels.

**Acceptance Scenarios**:

1. **Given** the bot token and chat id are in `.env`, **When** Raman runs `radar notify test`, **Then** a test alert
   reaches the macOS notification and the Telegram chat, and the command reports the result for each channel.
2. **Given** the bot token or the chat id is missing, **When** a digest goes out, **Then** only the macOS
   notification is sent, **And** `radar schedule status` says that Telegram is off.
3. **Given** Telegram is off, **When** Raman runs `radar notify test`, **Then** the macOS test alert goes out and
   the command says that Telegram is off and which values are missing.

---

### User Story 5 - Measure the delay from publication to alert (Priority: P3)

Raman runs `radar lag` and sees how long postings took from publication to first seen to alert in the last days.
The numbers tell him whether an hourly schedule is fast enough before he tries 30 minutes or a server (D8).

**Why this priority**: It does not make him faster today. It tells him whether the next step is worth it.

**Independent Test**: Insert postings with known `published_at`, `first_seen_at` and `alerted_at` in the test
database and check the median, the worst value and the adapter list that `radar lag` prints.

**Acceptance Scenarios**:

1. **Given** five postings alerted in the last 7 days, **When** Raman runs `radar lag`, **Then** it prints the
   count, and the median and worst time for publication → first seen, first seen → alerted, and publication →
   alerted.
2. **Given** some alerted postings come from an ATS that gives no publication date, **When** Raman runs
   `radar lag`, **Then** those postings count only in first seen → alerted, **And** the output lists that ATS as an
   adapter without `published_at`.
3. **Given** `radar lag --since 30d`, **When** it runs, **Then** it uses postings alerted in the last 30 days.

---

### Edge Cases

- **Mac asleep for a long time (days)**: no runs happen. Exactly one run starts after wake (launchd joins the
  missed runs into one, see Assumptions) and finds everything published in between. The digest can be large, and
  Telegram then shows the top postings and "and K more". `radar lag` shows the longer delay for those postings.
- **Mac turned off**: no runs happen. After Raman logs in again, the first run starts at the latest at the next
  hourly time (D15).
- **A run takes longer than one hour**: the next scheduled start finds the running run and exits (B8), as long as the
  lock is 2 hours old or less (D16). The digest of the long run still goes out.
- **The Mac sleeps in the middle of a run**: the run continues after wake. A run that died without a clean exit
  does not block later runs: the next run takes the lock over (D16).
- **A posting closes before the next digest**: it is not open, so no digest lists it.
- **A closed posting comes back**: sync treats it as new. If it was alerted before, it is not alerted again (B3).
  If it was never alerted and its verdict is `ok`, the next digest lists it.
- **A posting changes from `unclear` to `ok`** (after an edit by the company or a rule change): if it was first
  seen after the feature shipped, it was never alerted, so the next digest lists it. A posting marked by D9 never
  appears in a digest, also after it changes to `ok` or closes and comes back. A rule change can make one large digest. Telegram then shows the top
  postings and "and K more".
- **The profile version changes between runs**: the digest uses scores for the current version in `profile.yaml`.
  The run scores each digest candidate that has no score for that version.
- **A digest candidate has no score**: the digest lists it after all scored postings, with "no score" in place of
  the number.
- **`profile.yaml` is missing, or it has no facts for its version**: scoring fails, so the run is a whole-run
  failure (D11). The postings stay unalerted and go into the first digest after the problem is fixed.
- **Every company fails in one run**: the run counts as a whole-run failure, because this is how a network outage
  shows (D11).
- **Telegram is down but the macOS notification works**: the digest counts as sent (D12). Telegram does not get
  it later.
- **Both channels fail**: the digest counts as not sent. `alerted_at` stays empty, and the next run tries again
  with these postings (D12). `radar schedule status` shows the delivery error of each channel.
- **The run crashes after a channel delivered the digest and before `alerted_at` is written**: the next run sends
  these postings again. The spec accepts this duplicate. It never accepts a posting that is lost (D12).
- **A company is removed from `companies.yaml`**: the run marks it inactive (as `radar fetch` does now). Its
  postings leave the digest candidates, and the failing-company footer leaves it out (FR-015). If it comes back
  into the file, it is not a first fetch, so its unalerted open `ok` postings go into the next digest.
  _2026-12-31, [spec 007](../007-radar-health/spec.md) D8: the health line replaces the footer. It also names active companies only._
- **`companies.yaml` is missing, cannot be read, or lists no company**: this is a whole-run failure (D11). A run
  with no company is not counted as "every company fetch fails".
- **A run hangs** (for example, a database query that waits on a lock): for the first 2 hours, later runs find the
  lock and exit without sending anything (B8). After that, each later run counts as a whole-run failure and sends
  the stuck-run alert, at most once per 6 hours (D16, D7). The run does not kill the stuck process.
  `radar schedule status` shows the run in progress, its start time and that it is stuck.
- **The Mac restarts or the radar process crashes during a run**: the lock stays, but its process id is dead or
  belongs to no run. The next run takes the lock over and runs normally (D16).
- **The lock file is unreadable or has no process id or start time**: the run treats it as a lock with a dead
  holder and takes it over (D16).
- **The clock**: times are stored as `timestamptz` and shown in local time. A change to or from summer time can
  skip or repeat one hourly run, and the lock stops a repeated run from overlapping. If the clock moves back and
  the last failure alert time is in the future, the 6-hour rule treats it as expired (FR-004). A posting age is
  never shown as negative: a `published_at` in the future shows as age 0 (FR-001).
- **A long failing-company footer**: it counts inside the 4,096-character Telegram limit, like the "and K more"
  line (FR-015).
  _2026-12-31, [spec 007](../007-radar-health/spec.md) D7, D8: the health line replaces the footer. It has at most 600 characters._
- **The ATS gives a publication date later than first seen** (for example, a company re-dates a posting):
  `radar lag` leaves that posting out of the two intervals that start at publication and says how many it left
  out.
- **The first scheduled run after `radar schedule on`**: it starts at the next hourly time, not at once (D15).
  Postings that were in the database before the feature shipped do not appear in it (D9). Postings that manual
  fetches found after the feature shipped do appear (B4), so this first digest can be large.

## Decisions

Raman approved D1 to D8 in the grill on 2026-12-17. D9 to D16 are **NEW**: the spec and review lanes added them to close gaps
that the grill left open. Raman and the reviewer must check each NEW decision.

**D1. Three features, one spec each, in this order: apply early → more companies → CV-driven matching.** This spec
covers "apply early".
_When_: 2026-12-17. _Why_: Raman chose the fastest effect on the chance to be an early applicant. PLAN.md:44 says
to expand sources before precision.

**D2. Scheduled fetches run on the Mac with launchd. A run missed during sleep runs on wake. No server.**
_When_: 2026-12-17. _Why_: the database and the embeddings are local. Most postings appear in working hours. A
server can come later if `radar lag` shows misses.

**D3. Alerts go to a macOS notification and to a Telegram bot message.** Telegram gets only public posting data
(title, company, link, score, age) and never CV or profile data. The bot token is in `.env`.
_When_: 2026-12-17. _Why_: Raman's choice: the Mac when he works, the phone when he does not.
_2026-12-21, spec 005: a posting can have the line "fits: <reason>". This is an exception to "no profile data, no fact
text" (constitution 3.0.0, IV)._

**D4. An alert covers only new postings with verdict `ok`** (not `unclear`, not baseline, not closed), sorted by
score, with the score shown. Noise in `ok` is tuned in feature 3, not by an alert threshold.
_When_: 2026-12-17. _Why_: the eval is too weak for a threshold: P@10 70% against 67% random, on 15 labels.
_2026-12-21, spec 005: `ok` now follows spec 005 D11. After a check, the experience verdict replaces the title rule for
a posting with a fitting location. Before a check, the title rule drops it as before, and the summary counter shows that
it waits._

**D5. The fetch runs every hour. A run never starts while the previous one runs. No quiet hours.**
_When_: 2026-12-17. _Why_: Raman's choice: start with one hour. A 30-minute interval can come later.

**D6. One digest per run: one macOS notification (count and top posting, a click opens the full list) and one
Telegram message (every posting with title, company, score and link, sorted by score). No alert when a run finds
nothing new.**
_When_: 2026-12-17. _Why_: one message per run keeps the alerts useful. A message per posting would be noise.
_2026-12-21, spec 004: "No alert when a run finds nothing new" now holds for macOS only. Telegram gets the hourly summary (spec 004 D1)._
_2026-12-31, [spec 007](../007-radar-health/spec.md) D7: a digest or an hourly summary can have the health line. It never causes a message of its own._

**D7. Failures.** A whole-run failure (database or Docker down, network, crash, a stuck run: D16) sends one alert
to both channels.
The alert repeats at most once per 6 hours while the failure continues. One company that fails sends no alert.
After 3 failed fetches in a row, that company appears in a footer line of the next digest.
_When_: 2026-12-17. _Why_: a silent schedule is the worst outcome.
_2026-12-21, spec 004 (D10, OP1 (b)): the failure alert keeps its 6-hour rule. While it is not due, each failed run sends the fixed failure text to Telegram only._
_2026-12-31, [spec 007](../007-radar-health/spec.md) D1, D8: the health line replaces the footer line for a company with 3 failed fetches in a row._

**D8. Measure the lag.** Store `alerted_at` per posting. The digest shows the posting age (from `published_at`
when the ATS gives it). `radar lag` reports the median and the worst time for publication → first seen → alerted
over the last N days, and lists adapters without `published_at`. Application tracking is out of scope (Notion
tracker).
_When_: 2026-12-17. _Why_: it tells whether hourly is enough before a move to 30 minutes or a server.
_2026-12-21, spec 005: same rules. A posting that a check finds good days later has a long "first seen → alerted" time._

**D9 (NEW). Postings that exist before the feature ships count as alerted and stay out of `radar lag`.**
The change that adds `alerted_at` marks every posting already in the database as alerted, in a way that
`radar lag` can tell apart from a real alert.
_When_: 2026-12-17 (spec lane). _Why_: without it, the first digest would list every open `ok` posting from
earlier manual fetches (hundreds), and their "alert" times would make the lag numbers useless.
_2026-12-21, spec 005: no longer true for the title-dropped postings of spec 005 D23. `radar lag` counts them when a
digest sends them._
_2026-12-22, Raman: a marked posting that a check or Raman says fits goes into one digest, also a baseline one. Then it
is no longer marked._
_2026-12-22, from the review, not from Raman: `radar lag` leaves out baseline postings, also after a digest sends them._

**D10 (NEW). Posting text is shown as text in every channel, never run or interpreted.** Title, location and link
come from ATS boards, so they are untrusted input (constitution III). The company name comes from `companies.yaml`,
but it gets the same treatment.

- Telegram: the message is plain text with no parse mode, so Telegram applies no Markdown or HTML. Each field has
  line breaks, tabs, other control characters and Unicode direction marks (such as U+202E) replaced by one space, and is cut to 120 characters with "…".
  The link is the posting URL only if it starts with `https://` or `http://`. Otherwise the line shows "no link".
  Link previews are off.
- macOS notification: the radar passes posting text to the notification as data. Posting text never becomes
  part of a script or a shell command line. The same cleanup of control characters applies.
- Full list file: if the file format has markup, every posting field is escaped so that it shows as text. Links
  are only `http` or `https`. Opening the file runs no posting text.
- Known limit: Telegram turns any URL or `@name` inside plain text into a link. A title that contains a URL shows
  as a clickable link. The spec accepts this, because the message shows the real target, and plain text gives no
  way to turn it off.

_When_: 2026-12-17 (spec lane). _Why_: the brief requires the spec to say how Telegram text is escaped. Plain text
is the only mode in which no character of a title can change the format of the message.

**D11 (NEW). What counts as a whole-run failure, and what a failure alert may say.**

- A whole-run failure is one of these: the database is not reachable, the run crashes, `companies.yaml` is
  missing, cannot be read or lists no company, the embed or score step fails (this includes a missing
  `profile.yaml` or no facts for its version), every company fetch in the run fails (this is how a network outage
  shows), a live run holds the lock for more than 2 hours (D16).
- After a whole-run failure, the run sends no digest. Postings it stored stay unalerted and go into the next
  digest.
- The Telegram failure alert holds a fixed text for the failure kind, the time, and the next step (for example
  "start the database with `pnpm run db:up`"). It holds no error text, file path, connection string or stack
  trace. Error text can carry local paths with the user name, or text from an ATS response.
- The macOS failure alert and `radar schedule status` can show the first line of the error, because they stay on
  the Mac. The Telegram bot token is removed from any error text before the radar stores or shows it (FR-014).
- "3 failed fetches in a row" counts the company's last fetches in `fetch_runs`, manual `radar fetch` runs
  included. The footer shows the company name and the count, never the error text. Every digest shows the footer
  while the company's latest fetches keep failing. A footer alone never triggers a digest.
  _2026-12-31, [spec 007](../007-radar-health/spec.md) D1, D5, D8: the health line replaces this footer and its rule. It comes at most once a day for the
  same problems and names one problem for 7 days. It holds no error text._

_When_: 2026-12-17 (spec lane). _Why_: D7 names the kinds of failure but not how the run detects them. A network
outage does not raise an error in the run: each company fails on its own. Error text sent to Telegram would break
constitution IV.

**D12 (NEW). A digest counts as sent when at least one channel delivered it.**
`alerted_at` is set for its postings then, after the sends. This includes the postings that the Telegram message
leaves out as "and K more", because the list file holds them all. "Delivered" means: the macOS notifier finished
without an error, or the Telegram Bot API answered `ok`. Each send has a time limit, and a send that passes it
counts as failed. If Telegram fails and the macOS notification works, Telegram does not get that digest later.
`radar schedule status` shows the last delivery error of each channel. If both channels fail, `alerted_at` stays
empty and the next run sends these postings again. A failure alert counts as sent by the same rule (FR-004).
If the run stops after a send and before `alerted_at` is written, the next run sends these postings again: the
spec accepts a duplicate in this case, never a lost posting.
_When_: 2026-12-17 (spec lane). _Why_: B3 says that sending sets `alerted_at` but not what a partial send means.
This rule never loses a posting when both channels are down. A posting is sent twice only after a crash between
the send and the write.

**D13 (NEW). The run lock also covers the manual `radar fetch`.** A scheduled run that finds a run or a manual
fetch in progress exits without doing anything (B8). A manual `radar fetch` that finds a scheduled run in progress
prints that a scheduled run is in progress and exits with a non-zero code. In every other case its output stays as
today. The lock rules of D16 apply to the manual fetch too. It takes over a lock whose process is dead. It refuses
to run on a lock older than 2 hours with a live process: it prints the reason (for example "a run has been stuck
since 14:00") and exits with a non-zero code. It sends no alert, because Raman is at the terminal.
_When_: 2026-12-17 (spec lane). _Why_: a manual fetch and a scheduled run at the same time insert the same new
postings. One of them then fails on the unique key `(company_id, ats_job_id)` and the scheduled run would send a
crash alert.

**D14 (NEW). No "works again" message after a failure.** When runs succeed again, no extra alert goes out. The
next digest and `radar schedule status` show that runs work.
_When_: 2026-12-17 (spec lane). _Why_: the grill decided the failure alert only. Raman can ask for a recovery
message later.

**D15 (NEW). When the agent starts runs, and what it holds.** Runs start at a fixed minute of every hour. The
first run after `radar schedule on` starts at the next hourly time, not at once (`radar notify test` checks the
channels at once). After the Mac was off, the first run starts at the latest at the next hourly time after login. Runs happen
only while Raman is logged in. The agent runs the radar in the project folder from which `radar schedule on` ran,
with that folder's `companies.yaml`, `profile.yaml` and `.env`. The agent file holds no secret: the run reads the
Telegram values from `.env` each time.
_When_: 2026-12-17 (review lane). _Why_: launchd joins runs missed during sleep only for jobs on a calendar
interval, and Apple advises against a start at load (`man launchd.plist`, `StartCalendarInterval` and
`RunAtLoad`). The agent file lives in `~/Library/LaunchAgents`, outside the repository and its `.gitignore`.
_2026-12-28, [spec 006](../006-auto-check/spec.md) D6: the report can come up to about 12 minutes later. The hourly agent does not change._

**D16 (NEW). The run lock holds the process id and the start time, and a stuck run raises an alert.** Two runs
never overlap. The lock holds the process id of its holder and the time the holder started.

- If the holder process is dead (crash, reboot), the next run takes the lock over and runs normally.
- If the holder is alive and the lock is 2 hours old or less, the run exits without doing anything (B8).
- If the holder is alive and the lock is older than 2 hours, the run does not start. It counts as a whole-run
  failure (D11) and sends the failure alert of D7, at most once per 6 hours. The text names the start time, for
  example "job-radar: a run has been stuck since 14:00". The run does not kill the stuck process.
- A manual `radar fetch` follows the same rules, but it prints the reason and sends no alert (D13).

_When_: 2026-12-17 (Raman, after the spec review). _Why_: with the lock alone, a hung run blocked all later runs
with no alert, and D7 calls a silent schedule the worst outcome. A lock check by process id also frees the lock
after a crash or a reboot without a timer.

## Requirements _(mandatory)_

### Behaviors (B1–B8, confirmed by Raman on 2026-12-17)

- **B1**: `radar schedule on` MUST install a launchd agent in `~/Library/LaunchAgents` that starts a scheduled run
  every hour and starts a missed run once after wake. `radar schedule off` MUST unload and remove that agent.
  `radar schedule status` MUST show whether the schedule is on, the last run time and its result, and whether
  Telegram is on. Running `on` twice MUST leave exactly one agent.
  _2026-12-21, spec 004 (FR-008): `radar schedule status` shows one more line, the hourly summary state._
- **B2**: A scheduled run MUST, in this order, fetch all active companies (the same fetch and sync as
  `radar fetch`), embed the new postings, score them with the current profile version from `profile.yaml`, and
  send the digest.
- **B3**: The digest MUST hold the open, non-baseline postings of active companies with verdict `ok` and an empty
  `alerted_at`, sorted by score, highest first. Sending the digest MUST set `alerted_at` on each posting in it
  (D12). A posting with `alerted_at` set MUST never appear in a later digest, also after its content hash changes
  or after it closes and comes back.
  _2026-12-21, spec 005: `ok` now follows spec 005 D11. After a check, the experience verdict replaces the title rule
  for a posting with a fitting location. Before a check, the title rule drops it as before, and the summary counter
  shows that it waits._
- **B4**: A manual `radar fetch` MUST send no alert, MUST print the same output as today (except D13), and MUST
  leave `alerted_at` empty on the postings it finds, so that the next scheduled digest lists them.
- **B5**: The macOS notification MUST show the count of postings and the top posting (title, company, score). A
  click on it MUST open a local file with the full list of that digest: title, company, score, age and link for
  each posting.
  _2026-12-21, spec 005: the HTML list also shows the reason of the experience check (spec 005 D20)._
- **B6**: Telegram MUST get one message per digest with each posting's title, company, score, age and link, sorted
  by score. When the message would pass Telegram's limit of 4,096 characters, it MUST hold the top postings by
  score that fit, then a line "and K more". The bot token and the chat id MUST come from `.env`. If one of them is
  missing, the run MUST send only the macOS notification, and `radar schedule status` MUST say that Telegram is
  off. `radar notify test` MUST send a test alert to both channels and report the result for each.
  _2026-12-21, spec 004 (D8, FR-007): a digest message ends with the summary lines. The "and K more" rule cuts posting lines first._
  _2026-12-21, spec 005: a posting can have the line "fits: <reason>". This is an exception to "no profile data, no fact
  text" (constitution 3.0.0, IV)._
  _2026-12-23, Raman: the order is by age group first, then by score; see FR-001._
- **B7**: The run MUST NOT start Docker. If the database is not reachable, the failure alert MUST say to start it
  (`pnpm run db:up`), with the repeat rule of D7.
- **B8**: Two runs MUST never overlap. The lock MUST hold the process id and the start time of its holder (D16).
  - A run that finds a live holder and a lock 2 hours old or less MUST exit without fetching, scoring or sending
    anything.
  - A run that finds a dead holder MUST take the lock over and run normally.
  - A run that finds a live holder and a lock older than 2 hours MUST NOT start. It MUST count as a whole-run
    failure and send the failure alert of D7 ("job-radar: a run has been stuck since 14:00"), at most once per
    6 hours. It MUST NOT kill the holder.
  - D13 adds the manual fetch.

### Functional Requirements

- **FR-001**: The digest MUST show each posting's age from `published_at` when the ATS gives it. Otherwise it
  MUST show the age from `first_seen_at` and mark it as "first seen". An age below zero MUST show as 0.
  _2026-12-23, Raman: the age is in words ("posted 5 hours ago", "posted 3 weeks ago", "first seen 2 days ago";
  under 1 hour "today"). Order in the digest (also D4, B5, B6): published in the last 14 days first, then the rest; by
  score inside each group. Without a publish date the first-seen date sets the group._
  _2026-12-23, Raman: no digest holds a posting older than 30 days, by `published_at`, or by `first_seen_at` without
  one. Exactly 30 days is still in (the limit was 90 days for some hours that day). Such a posting is not marked as alerted and keeps its verdict. This replaces the
  mark "(open a long time)" for postings over 180 days._
- **FR-002**: A digest candidate without a score for the current profile version MUST appear after the scored
  postings, with "no score" in place of the number.
- **FR-003**: A run that finds no digest candidates MUST send nothing. The failing-company footer alone MUST NOT
  trigger a digest (D11).
  _2026-12-21, spec 004 (D1, D11): reversed for Telegram while the hourly summary is on. A run with no digest candidates sends the summary to Telegram. macOS still gets nothing, and footer lines alone still trigger no digest._
  _2026-12-31, [spec 007](../007-radar-health/spec.md) D7: the health line replaces the failing-company footer. It also triggers no message._
- **FR-004**: A whole-run failure (D11) MUST send a failure alert to every channel that is on, unless the last
  failure alert went out less than 6 hours before. The run MUST record the time of each failure alert that at
  least one channel delivered (D12). A recorded time in the future (the clock moved back) MUST count as more than
  6 hours before.
- **FR-005**: The run state (last run start and end, result, failure kind, last failure alert time, last delivery
  error per channel, and the run lock) MUST be readable and writable when the database is down.
  _2026-12-21, spec 004 (FR-006, FR-014): the run state also holds the report window end. The Telegram delivery entry also records the result of a summary-only message and of a failure text._
- **FR-006**: Every channel MUST treat posting text as described in D10.
- **FR-007**: Telegram messages MUST hold only posting title, company, score, age and link, the "and K more"
  line, the failing-company footer, the note "already applied <date>, <status>", the footer line "Notion failed:
  applied postings not hidden" (D11 of spec 003), or the fixed failure and test texts. They MUST hold no profile
  data, no fact text, no CV data, no error text and no file paths.
  _Changed 2026-12-19 by spec 003 (OP5 (a), constitution 2.1.0): the note and the D11 line._
  _Changed 2026-12-21 by spec 004 (OP2 (a), constitution 2.2.0): the first lines and summary lines of spec 004 FR-003, with the count of postings hidden as applied._
  _2026-12-31, [spec 007](../007-radar-health/spec.md) FR-003: the health line replaces the failing-company footer. It holds company names, counts and times._
  _2026-12-21, spec 005: a posting can have the line "fits: <reason>". This is an exception to "no profile data, no fact
  text" (constitution 3.0.0, IV)._
- **FR-008**: `radar lag` MUST accept `--since <window>` in the format of `radar new` (`12h`, `2d`, `1w`), default
  `7d`. It MUST use postings with `alerted_at` in that window, except postings marked as alerted by D9.
- **FR-009**: `radar lag` MUST print the count of postings, and the median and the worst value for publication →
  first seen, first seen → alerted, and publication → alerted. Postings without `published_at` count only in
  first seen → alerted. Postings with `published_at` later than `first_seen_at` MUST stay out of the two
  publication intervals, and the output MUST say how many it left out.
  _2026-12-21, spec 005: same rules. A posting that a check finds good days later has a long "first seen → alerted"
  time._
- **FR-010**: `radar lag` MUST list each ATS adapter that has alerted postings without `published_at` in the
  window, with their count.
- **FR-011**: The existing CLI commands MUST keep their names and inputs. The new commands are `radar schedule
on|off|status`, `radar notify test` and `radar lag`.
- **FR-012**: `.env.example` MUST list the two Telegram settings with empty values. No real token or chat id
  enters the repository (constitution VI).
- **FR-013**: Tests MUST use fake channels and fake ATS responses. No test sends a real Telegram message, shows a
  real notification or installs a real launchd agent. To make this possible, the run and the commands get the
  current time, the process check (is this process id alive), the agent folder, the run state folder, the list
  file folder, the database connection, and the runner for `launchctl` and the notifier as inputs. Tests check the agent definition and the `launchctl` and
  notifier calls that the fakes receive. The behavior of the real OS (a run after wake, the click on a
  notification, a real Telegram message) is checked by hand once, and the PR records the result.
- **FR-014**: The Telegram bot token MUST NOT appear in the agent file, the run state, `radar schedule status`,
  any log or console output, or any alert. Error text that contains it MUST have it removed first. A test checks
  this with a fake Telegram error that contains the token.
- **FR-015**: The failing-company footer MUST name only active companies. In Telegram, the footer and the
  "and K more" line MUST fit inside the 4,096-character limit with the postings. When the footer itself is too
  long, it names the companies with the most failures in a row and ends with "and N more companies".
  _2026-12-31, [spec 007](../007-radar-health/spec.md) D7, D8: the health line replaces the footer. It names active companies only, has at most 600 characters,
  and names new problems first._

### Key Entities

- **Posting** (`postings`): gets one new attribute, `alerted_at`: when a digest with this posting was sent. Empty
  means "not alerted yet". The attribute also tells day-one postings (D9) apart from real alerts.
- **Fetch run** (`fetch_runs`): unchanged. One row per company per fetch. It is the source of the "failed N times
  in a row" count.
- **Score** (`matches`): unchanged. The digest reads the score for the current profile version.
- **Run state** (outside the database): the last run start and end, its result and failure kind, the time of the
  last failure alert, the last delivery error per channel, and the lock that stops overlapping runs (process id
  and start time). It lives outside the database because it must work when the database is down.
- **Digest**: the set of postings one run alerts about, with the failing-company footer. The full list file of a
  digest is a local file on the Mac.
- **Channel**: macOS notification or Telegram. Telegram is on only when both the bot token and the chat id are
  set.

### Components and data

```mermaid
flowchart LR
  subgraph cli["CLI (radar)"]
    schedule["schedule on / off / status"]
    notifytest["notify test"]
    lagcmd["lag"]
    manual["fetch (manual)"]
  end

  launchd["launchd agent<br/>every hour, once after wake"]
  run["scheduled run"]
  fetch["fetch and sync<br/>all active companies"]
  ats["public ATS APIs"]
  embed["embed and score<br/>current profile version"]
  digest["digest<br/>open, non-baseline, ok,<br/>alerted_at empty"]
  notifier["notifier"]
  mac["macOS notification<br/>count and top posting"]
  listfile["local list file<br/>full digest"]
  tg["Telegram bot message<br/>plain text"]

  postings[("postings<br/>alerted_at")]
  fetchruns[("fetch_runs")]
  matches[("matches")]
  state[("run state<br/>lock, last run, failures,<br/>last failure alert")]

  schedule -->|installs or removes| launchd
  schedule -->|reads| state
  launchd --> run
  run -->|takes lock| state
  manual -->|checks lock| state
  manual --> fetch
  run --> fetch
  fetch --> ats
  fetch --> postings
  fetch --> fetchruns
  run --> embed
  embed --> matches
  run --> digest
  postings --> digest
  matches --> digest
  fetchruns -->|3 failed in a row: footer| digest
  digest --> notifier
  digest -->|sets alerted_at| postings
  run -->|whole-run failure, at most once per 6 h| notifier
  run -->|result, failure time| state
  notifytest --> notifier
  notifier --> mac
  mac -->|click| listfile
  notifier --> tg
  lagcmd -->|published_at, first_seen_at, alerted_at| postings
```

## Constitution Check

- **I (test or eval)**: each behavior B1–B8 and each NEW decision gets a vitest test with fake channels, fake ATS
  responses and a temporary agent folder (FR-013).
- **II (fresh labels)**: does not apply. The feature changes no embeddings, scores, ranking or rules.
- **III (untrusted posting text)**: D10 says how each channel shows posting text. The failing-company footer and
  the failure alerts carry no ATS text (D11).
- **IV (no secrets or personal data to an API)**: **this feature needs a change to principle IV.** A Telegram
  request carries the bot token (Telegram's credential for this bot, sent only to the Telegram Bot API) and the
  chat id of Raman's chat. Raman approved Telegram in D3, but principle IV forbids any secret in an outbound
  request, and it says that the radar holds no API key. The messages carry no other secret and no personal data
  (FR-007). Raman must approve a constitution amendment (MINOR) that allows this one exception before the plan.
- **V (one idea per change)**: the plan must split the work. A possible order: `alerted_at` and the digest query,
  the scheduled run and the lock, the macOS channel, the Telegram channel, failure alerts, `radar schedule`,
  `radar lag`.
- **VI (example data only)**: the Telegram values live in `.env`. Only empty names go into `.env.example`
  (FR-012).
- **VII–X (SQL and migrations)**: `alerted_at` and the D9 marking come in a new migration (`0010`), with a
  `-- Down Migration` that drops the column. The migration runs on a database that has rows. The digest query, the
  `alerted_at` write, the failing-company count and the `radar lag` query live in `src/query` or `src/collect`,
  take a `Db`, and run no `BEGIN` or `COMMIT`. The scheduled run owns the transactions, as `radar fetch` does now:
  one per company for the fetch, and one for the `alerted_at` write after the sends. New CLI commands only parse
  input, call functions outside `src/app`, and shape the output. Code lives in `src/alert/` (constitution 1.2.0).
- **XII (ATS adapters)**: no adapter changes. `radar lag` reads which adapters give no `published_at` from the
  stored postings.
- **What Must Not Change**: item 1 (a failed fetch never closes postings) and item 2 (baseline) stay. Item 3 holds:
  the digest reads only open postings of active companies. Item 8 holds: existing commands keep their names and
  inputs (FR-011). D13 adds one refusal to `radar fetch` while a scheduled run is in progress or stuck. Its
  inputs do not change.

## Out of Scope

- Application tracking (it stays in the Notion tracker) and cover letters.
- A server or a cloud runner, a 30-minute interval, and quiet hours.
- New sources or companies (feature 2), and matching or score changes (feature 3).
- Telegram commands or buttons. The bot only sends messages.
- A separate alert when runs work again after a failure (D14).
- Resending a digest to Telegram after Telegram failed and the macOS notification worked (D12).

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: While the Mac is awake and the schedule is on, the time between two scheduled runs is at most 70
  minutes (one interval and run time).
- **SC-002**: In a window with no manual `radar fetch`, the median first seen → alerted time in `radar lag` is under
  15 minutes (the same run).
- **SC-003**: Over the first two weeks of use, no posting appears in two digests, except after a crash between a
  send and the `alerted_at` write (D12).
- **SC-004**: When the database is down, both channels get a failure alert in the first run after it went down,
  and at most 4 failure alerts in 24 hours.
- **SC-005**: No Telegram message in the tests holds a field other than those that FR-007 allows.
- **SC-006**: After two weeks, `radar lag` gives Raman the median and worst publication → alerted times, so he can
  decide between hourly, 30 minutes and a server.

## Assumptions

- launchd starts a missed run once after wake, not once for each missed interval, only for a job on a calendar
  interval (`StartCalendarInterval`). A job on `StartInterval` misses the runs during sleep and does not run on
  wake (`man launchd.plist`). The acceptance test checks the agent definition. The real sleep behavior is checked
  by hand once (FR-013).
- A launchd agent in `~/Library/LaunchAgents` runs only while its user is logged in.
- launchd does not start a second copy of a job that is still running. The run lock is still needed for the manual
  `radar fetch` (D13) and for a hung run (D16).
- A click action on a macOS notification needs a notifier that supports one. The plan picks it and records the
  hand check.
- The Mac runs Docker with the database most of the time. When it does not, the failure alert covers it (B7).
- Raman creates the Telegram bot and finds the chat id by hand. The radar gives no setup flow beyond
  `radar notify test`.
- The full list file of each digest stays on the Mac. Where it lives, and the file format, are plan decisions
  within D10.
- `--since` with default `7d` is the "last N days" of D8, in the window format that `radar new` uses now.
- Telegram's message limit is 4,096 characters of text.
