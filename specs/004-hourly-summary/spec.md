# Feature Specification: A Telegram report every hour (hourly summary)

**Feature Branch**: `spec/hourly-summary`

**Created**: 2026-12-21

**Status**: Approved by Raman on 2026-12-21 (spec gate)

**Input**: User description: "я хочу, чтобы у меня в telegram был отчет каждый час, когда мак активен, есть что-то
новое или нет, отчет должен быть всегда". From the grill on 2026-12-21: every scheduled run sends one Telegram
message. When nothing new fits, that message is a short summary with all the numbers.

## Summary

Now a scheduled run sends nothing when no new posting fits (feature 1, FR-003: "nothing new, nothing sent; a footer
alone never triggers a digest"). So a quiet hour and a broken radar look the same in Telegram: no message. Raman
cannot tell whether the radar ran, what it saw, and why nothing reached him.

This feature reverses feature 1 FR-003 for Telegram. Each scheduled run sends one Telegram message. When nothing new
fits, the message is a short summary: the companies fetched (ok and failed), the new postings seen, how many of them
were dropped by location and by role, how many are unclear and how many fit, how many fit but are hidden as applied,
the Notion state and the discovery state of today. When something new fits, the message is the digest of today with
the same numbers at its end. The numbers cover the time since the run whose report last reached Telegram, so after
sleep the first summary covers the whole sleep.

macOS notifications do not change: they come only for real new postings (D3). A summary that Telegram does not
accept is dropped, not queued (B4). A manual `radar fetch` sends nothing (B5). One setting turns the summary off
(B6).

This feature changes no rule about which postings fit (Out of Scope).

## User Scenarios & Testing _(mandatory)_

### User Story 1 - A summary every hour when nothing new fits (Priority: P1)

The Mac is awake. A scheduled run fetches every company and finds no new posting that fits. Raman gets one Telegram
message with the numbers of the last hour. He sees that the radar works, and why nothing reached him.

**Why this priority**: This is the request. Without it, a quiet hour and a broken radar look the same.

**Independent Test**: Run one scheduled run against the test database with fake ATS answers, a fake Notion answer, a
fixed clock and fake channels. Check the text that the fake Telegram channel gets, and that the fake macOS notifier
gets nothing.

**Acceptance Scenarios**:

1. **Given** the report of the 13:00 run reached Telegram, 120 active companies, and a run at 14:00 in which 118
   fetches succeed and 2 fail, and 9 new postings first seen after 13:00 (4 dropped by location, 3 dropped by role,
   1 unclear, 1 fit and hidden by a Notion row with status "In progress"), **When** the run ends, **Then** Telegram
   gets exactly this message:

   ```text
   job-radar 14:00: nothing new since 13:00
   companies: 118 ok, 2 failed
   new postings: 9 (location 4, role 3, unclear 1, fit 1)
   fit, hidden as applied: 1
   Notion: ok
   discovery today: 2 added
   ```

   **And** the macOS notifier gets no call, **And** the run result is "nothing-new" (D8, FR-002).

2. **Given** a run with no new posting since the last report, **When** the run ends, **Then** Telegram gets the summary
   with "new postings: 0", **And** the line "fit, hidden as applied" is left out when its count is 0 (FR-003).
3. **Given** posting P is dropped by both rules (its location is outside the allowed list and its title fails the role
   rule), **When** the run counts it, **Then** P counts once, as "role" (D5: the role rule wins, as the `verdict`
   column does).
4. **Given** the new postings of the window, **When** a test calls `listNewPostings` with `includeDropped` and the
   window start right after the run, and leaves out the postings first seen exactly at the window start, **Then** the
   list holds the same postings that the summary counted, and its verdicts give the same counts (D5). A check by hand
   is only rough: `radar new --since` takes only `12h`, `2d` or `1w`, so Raman can run `radar new --all --since 1h`.
5. **Given** the Notion settings are empty, **When** the run sends the summary, **Then** the Notion line is
   "Notion: off" **And** the line "fit, hidden as applied" is left out (D7).
6. **Given** the Notion read of this run failed, **When** the run sends the summary, **Then** the Notion line is
   "Notion: failed" **And** the line "fit, hidden as applied" is left out (D7). The footer line of feature 3 D11 is not
   in the summary (D8).
7. **Given** discovery has not run today (the time is before 09:00, or this is the 09:00 run and discovery runs after
   the send), **When** the run sends the summary, **Then** the discovery line is "discovery today: not run yet" (D7).
8. **Given** today's discovery step added 0 companies, HN failed, the target list is "missing" and Jobicy is ok,
   **When** the run sends the summary, **Then** the discovery line is "discovery today: 0 added, failed: target list,
   HN" (D7). A source that is off or "none" is not named.
9. **Given** the report of the run that started on 2026-12-20 at 22:40 reached Telegram, **When** a run on 2026-12-21
   at 08:00 sends the summary, **Then** the first line is "job-radar 08:00: nothing new since 2026-12-20 22:40" (D4).
10. **Given** no report has reached Telegram since this feature shipped, **When** a run at 14:00 sends the first
    summary, **Then** its window is the last hour: "since 13:00" (D4).
11. **Given** the 09:00 discovery step added 2 companies and HN failed, and the 10:00 retry (feature 2, D7 amended
    2026-12-21) read HN with success and added 1 more company, **When** the 11:00 run sends the summary, **Then** the
    discovery line is "discovery today: 3 added" (D7: a source counts as failed only by its latest result of today).
12. **Given** the latest attempt of today's discovery step failed as a whole (feature 2: the step threw), **When** the
    next run sends the summary, **Then** the discovery line is "discovery today: failed" (D7).
13. **Given** the stored window end is 16:00 and the clock moved back, so the run starts at 15:00, **When** the run
    sends the summary, **Then** its window is the last hour: "since 14:00" (D4).
14. **Given** the report of the 13:00 run reached Telegram, a manual `radar fetch` at 13:30 found posting P, and the
    14:00 run found posting Q, **When** the 14:00 run counts, **Then** P and Q each count once, **And** a posting
    that the 13:00 run found (first seen at 13:00) does not count again (D4).
15. **Given** in the window a baseline posting, a posting that closed before the count, and a posting of a company that is no
    longer active, **When** the run counts, **Then** none of the three counts (D5).
16. **Given** a company failed its last 3 fetches (the failing-company footer of feature 1) and discovery added 2
    companies that no digest showed yet, **When** a run with no digest candidate sends the summary, **Then** the
    message holds no footer line, **And** the "2 companies added" line waits for the next delivered digest (feature 2,
    B9; D8).
    _2026-12-31, [spec 007](../007-radar-health/spec.md) D7, D8: the health line replaces the failing-company footer. When it is due, this message has it as the
    second line._
17. **Given** the count query fails with a database error and there is no digest candidate, **When** the run ends,
    **Then** nothing is sent, the run result is "nothing-new", no failure alert goes out, **And** the stored window
    end does not change (FR-009).

---

### User Story 2 - The digest carries the same numbers (Priority: P1)

A run finds new postings that fit. Raman gets the digest as today, and the summary numbers at its end. He gets one
message per run, never two.

**Why this priority**: B1. The numbers must come every hour, also in the hours that bring a digest.

**Independent Test**: Run one scheduled run with fake ATS answers that hold new `ok` postings. Check the Telegram text,
the macOS notification text and the HTML list file.

**Acceptance Scenarios**:

1. **Given** a run with 2 digest candidates, **When** the run sends the digest, **Then** Telegram gets one message: the
   digest of today (header, posting lines, the footer lines of features 1 to 3), then the line "summary since 13:00",
   then the summary lines of story 1 (D8).
2. **Given** the same run, **When** it sends the digest, **Then** the macOS notification and the HTML list file are the
   same as before this feature (D3).
3. **Given** a digest with 60 postings, **When** the run builds the Telegram text, **Then** the text stays inside
   4,096 characters, the summary lines stay complete, **And** the posting lines are cut first, with the "and K more"
   line of feature 1 (B6 and FR-015 there, D8).
4. **Given** the Telegram send of a digest fails and the macOS notification works, **When** the run ends, **Then** the
   postings are marked as alerted as today (feature 1, D12), the digest is not sent to Telegram again, **And** the
   next report starts its window at the end of the window of the last report that reached Telegram (D4, D9).
5. **Given** a digest candidate that was first seen before the window (it changed from `unclear` to `ok`, or a Notion
   row stopped hiding it, feature 3 D6), **When** the run sends the digest, **Then** it is a posting line of the
   digest, **And** it is not in the counts, which hold only postings first seen in the window (D5).
6. **Given** the count query fails, **When** the run sends a digest, **Then** the digest goes out without the line
   "summary since …" and without summary lines, **And** the stored window end does not change (FR-009).

---

### User Story 3 - No network: the summary is dropped, the next one covers the gap (Priority: P2)

The Mac sleeps. A run in a DarkWake has no network, or Telegram is down. That summary does not reach Telegram. It is
not kept. The next run that reaches Telegram sends a fresh summary that covers the whole time since the last report.

**Why this priority**: B2 and B4. A queue of old summaries after a night of sleep would be noise. One fresh summary
says all of it.

**Independent Test**: Run several scheduled runs with a fake Telegram that fails, then works. Check what each send
holds and the window that the state keeps.

**Acceptance Scenarios**:

1. **Given** the report of the 22:00 run reached Telegram and the run at 23:00 finds nothing new and the Telegram send
   fails, **When** the run ends, **Then** the run result is "nothing-new", no failure alert goes out, the Telegram
   delivery error is in the run state, the macOS delivery entry does not change, **And** the stored window end stays
   22:00 (B4, D9).
2. **Given** scenario 1, **When** the run at 08:00 finds nothing new and Telegram works, **Then** Telegram gets one
   summary "since 22:00", whose counts cover every posting first seen after 22:00 (B2). It gets no copy of the 23:00
   summary.
3. **Given** a digest with postings whose sends both fail, **When** the run ends, **Then** the postings stay unalerted
   and go into the next digest (feature 1, D12, unchanged), **And** that next digest carries the summary of the longer
   window (B4).
4. **Given** a run in a DarkWake where every company fetch fails and the last failure alert went out less than 6 hours
   ago, **When** the run ends, **Then** it is a whole-run failure as today (feature 1, D11), it tries to send only to
   Telegram the fixed text "every company fetch failed" (D10), that send fails and is dropped, the time of the last
   failure alert does not change, **And** the stored window end does not change (D4).

---

### User Story 4 - The switch and the manual fetch (Priority: P2)

Raman can turn the summary off. A manual `radar fetch` never sends anything.

**Why this priority**: B5 and B6. Raman may find the hourly message too much. The terminal run must stay quiet.

**Independent Test**: Run scheduled runs with the setting set to "0" and unset, and one manual `radar fetch`, with fake
channels.

**Acceptance Scenarios**:

1. **Given** `HOURLY_SUMMARY` is "0", "false" or "OFF" in `.env`, **When** a scheduled run finds nothing new, **Then**
   it sends nothing (feature 1 FR-003, as before this feature) (B6, D11).
2. **Given** `HOURLY_SUMMARY=0`, **When** a scheduled run sends a digest, **Then** the Telegram text is the same as
   before this feature, with no summary lines (D11).
3. **Given** `HOURLY_SUMMARY` is unset, empty or "1", **When** a scheduled run ends, **Then** the summary is on (D11).
4. **Given** Raman runs `radar fetch` by hand and new postings are found, **When** it ends, **Then** it sends nothing to
   any channel, its console output is the same as before this feature, **And** the stored window end does not move
   (B5). The postings it found count in the next scheduled summary.
5. **Given** the Telegram token or chat id is empty, **When** a scheduled run finds nothing new, **Then** nothing is
   sent anywhere (feature 1, B6: Telegram is off).
6. **Given** any state of the setting, **When** Raman runs `radar schedule status`, **Then** it shows one line
   "Hourly summary: off", "Hourly summary: on, last report <YYYY-MM-DD HH:MM>" or "Hourly summary: on, no report yet"
   (FR-008).

---

### User Story 5 - A failed run reports every hour too (Priority: P3)

The database is down for 5 hours. Today Raman gets one failure alert and then nothing for 6 hours. With this feature,
each scheduled run in that time sends the fixed failure text to Telegram.

**Why this priority**: Decision 1 says "every scheduled run sends a Telegram report". A failed run has no numbers,
but it can say that it failed. Raman confirmed this reading at the spec gate on 2026-12-21 (OP1).

**Independent Test**: Run scheduled runs with a fake database that is not reachable, a fixed clock and fake channels.

**Acceptance Scenarios**:

1. **Given** the database is down and no failure alert went out in the last 6 hours, **When** a scheduled run starts at
   10:00, **Then** both channels get the failure alert of feature 1 (D7 there, unchanged), **And** that alert is the
   run's Telegram message (D10).
2. **Given** the failure alert went out at 10:00, **When** the run at 11:00 fails the same way, **Then** Telegram gets
   the fixed failure text of feature 1 D11 for that kind, the macOS notifier gets nothing, **And** the time of the last
   failure alert stays 10:00 (D10).
3. **Given** the failure continues, **When** the runs at 11:00 to 15:00 send their failure texts, **Then** the run at
   16:00 sends the full failure alert again to both channels (the 6-hour rule of feature 1 D7).
4. **Given** the database comes back, **When** the run at 16:00 succeeds and finds nothing new, **Then** Telegram gets a
   summary whose window starts at the last report with numbers, not at the last failure text (D4).
5. **Given** a run that finds a live run holding the lock (feature 1, B8), **When** it exits, **Then** it sends nothing
   (D10): the holder sends the report.

---

### Edge Cases

- **A run takes more than an hour** (discovery up to 20 minutes, many companies): the next run exits on the lock and
  sends nothing (D10). The run that holds the lock sends one report. Its window covers the whole time.
- **The Mac sleeps all night**: launchd starts one missed run on wake (feature 1, D2). Its summary covers the time
  since the last report that reached Telegram (B2).
- **A manual `radar fetch` between two runs**: it sends nothing. The postings it found have a first-seen time in the
  window, so the next scheduled summary counts them (B5).
- **A posting first seen in the window and closed before the summary**: it is not open, so it is not counted. This is
  the same set that `listNewPostings` returns (D5).
- **Baseline postings** (the first fetch of a company, and the old postings of a company that discovery added): never
  counted. They are not new (constitution, "What Must Not Change" item 2).
- **A company dropped by the auto-drop step in this run**: the auto-drop runs after the fetch step (feature 2, D10), so
  the companies line counts its fetch (D6). It is not active when the run counts, so its postings are not counted (D5).
- **A fit posting in the window that an earlier digest already showed** (the window did not move because only the macOS
  part of that digest was delivered): it counts as "fit". The first line of a summary-only message still says "nothing
  new", because no posting waits for a digest. Across the reports that reached Telegram, a posting counts at most once
  (D4).
- **A posting hidden as applied for weeks** (feature 3, D6: it stays unalerted and hidden in every run): it counts in
  "fit, hidden as applied" only in the window in which it was first seen. When a Notion row stops hiding it, it goes
  into a digest as a posting line, but it is not counted again (D5).
- **A posting whose verdict changes after the window** (for example `unclear` to `ok` after an edit): it was counted
  once, with its verdict at that count. It is not counted again, because its first-seen time does not change.
- **A closed posting that comes back**: sync gives it a new first-seen time (constitution, "What Must Not Change" item
  4), so it is new again and counts in the window of its return.
- **The summary was off for some days and is turned on again**: the first summary covers the time since the last report
  that reached Telegram, as after a long sleep (B2).
- **The counts cannot be read** (a database error in the count query): the run does not fail. A digest goes out
  without the summary lines. With no digest, nothing is sent. The window does not move (FR-009).
- **The clock moves back** (the stored window end is later than the start of this run): the window is the last hour, as
  with no stored report (D4).
- **The summary text holds no company name, title, link or error text**: only fixed words, numbers, times and the fixed
  source names (FR-004).
  _2026-12-31, [spec 007](../007-radar-health/spec.md) D7: a due health line is an exception. It holds company names, but no error text._

## Decisions

Raman made decisions 1 to 3 in the grill on 2026-12-21. Their bold text follows the grill record. D4 to D11 are
**NEW**: the spec lane added them on 2026-12-21 to close gaps that the grill left open. Raman approved them at the
spec gate on 2026-12-21 (OP3).

**D1. Every scheduled run sends a Telegram report, also when nothing new fits.**
_When_: 2026-12-21. _Why_: Raman: "отчет должен быть всегда". A quiet hour must look different from a broken radar.

**D2. When nothing new fits, the report is a short summary with all numbers: companies checked, new postings seen, how
many dropped by location and by role, failures (fetch errors), Notion state, discovery state.**
_When_: 2026-12-21. _Why_: Raman: "короткая сводка, со всеми цифрами".

**D3. The hourly summary goes to Telegram only. macOS notifications stay only for real new postings (as today).**
_When_: 2026-12-21. _Why_: Raman's choice in the grill. The macOS notification stays the signal for a real new
posting.

**D4 (NEW). The window of a report ends at the start time of this run, and starts at the end of the window of the last
report that reached Telegram.** A posting is in the window when its first-seen time is after the window start and at
or before the window end. The start time of a run is the time that its fetch step writes as the first-seen time of the
postings it finds, so each run's own postings fall in its own window. A report "reached Telegram" when the Telegram
Bot API answered `ok` to a summary, or to a digest with summary lines. The run state then keeps the end of the window
of that report. The first line names the window start as "since HH:MM" on the same local day, and "since YYYY-MM-DD
HH:MM" on an earlier day. With no stored window end (the first report after the feature ships), or with a stored end
later than the start of this run (the clock moved back), the window is the hour before the start of this run. A
failure text (D10) does not move the window.
_When_: 2026-12-21 (spec lane; window bounds made exact in the spec review). _Why_: B2 names the window "since the
last sent report". The end of one window is the start of the next, and the run lock keeps every manual fetch out of
a run, so a manual fetch between two runs falls in the next window. Among the reports that reached Telegram, no posting
is counted twice or missed. A report that did not reach Telegram does not count, so the next one counts its postings
again.

**D5 (NEW). The new postings of a window are the open, non-baseline postings of active companies that were first seen
in the window (D4): the set that `listNewPostings` with `includeDropped` returns for the window start, without the
postings first seen exactly at the window start.** The run counts after its scoring step, and each posting counts in
exactly one bucket by its `verdict` at that time: "drop" splits into "role" (`role_reason` is set) and "location" (all
other drops), then "unclear" and "fit" (`ok`). A posting that both rules drop counts as "role", because the `verdict`
column takes the role rule first (migration 0008). So T = L + R + U + F. "Fit, hidden as applied" (H) counts the fit
postings of the window that the applied filter of this run's Notion read hides (status "In progress", feature 3 D4,
D5, D7, D8), whether or not a digest showed them before. H is a part of F, not a fifth bucket.
_2026-12-23, Raman: the set leaves out the postings older than 30 days at the window end (spec 001 FR-001), so T, F
and H hold no posting that a digest leaves out for its age._
_When_: 2026-12-21 (spec lane). _Why_: B3 lists these numbers but not the set. One set that an existing query returns
lets a test check every number, and `radar new --all` shows that set by hand, plus the postings over the age limit (its
`--since` takes only `12h`, `2d` or `1w`, so the hand check is rough).
_2026-12-21, spec 005: new line "not checked by experience: <N>" before the Notion line, part "experience <E>" after
"role" when E > 0, and T = L + R + E + U + F (spec 005 D21)._

**D6 (NEW). The companies line counts this run's fetch step: the active companies fetched, as "N ok, M failed".**
_When_: 2026-12-21 (spec lane). _Why_: each run fetches every active company, so this run's step is the latest state of
each one. A sum over the window would count a company once per run.

**D7 (NEW). The Notion line and the discovery line show their state when the run sends the report.** The Notion line
is "Notion: ok", "Notion: failed" or "Notion: off", from this run's read (feature 3, D10). With "failed" or "off" the
hidden count is unknown, so its line is left out. The discovery line shows today's step from the run state:
"discovery today: not run yet" when no attempt ran today, "discovery today: failed" when the latest attempt of today
failed as a whole, else "discovery today: <A> added", with ", failed: <sources>" when sources are failed. A is the
count of companies added today over all attempts (feature 2, B5 cap count). A source is failed when its latest
result of today is "failed" or "missing": a source that failed at 09:00 and then worked in a retry of the same day
(feature 2, D7 amended 2026-12-21) is not named. Discovery and its retries run after the digest step (feature 2,
D10), so the result of this run's attempt shows in the next report.
_When_: 2026-12-21 (spec lane). _Why_: B3 asks for the Notion state and the discovery state of today. Moving discovery
before the send would hold the report back up to 20 minutes.

**D8 (NEW). Two message shapes.** With no digest candidate: the first line "job-radar HH:MM: nothing new since
<start>", then the summary lines. With candidates: the digest of today (header, posting lines, "and K more", the
footer lines of features 1 to 3), then the line "summary since <start>", then the summary lines. The summary lines
are, in this order: companies, new postings, "fit, hidden as applied" (left out when 0 or unknown), Notion, discovery.
A summary-only message holds no footer lines of features 1 to 3 (failing companies, discovery failed N days, companies
added, Notion failed). When the 4,096-character limit cuts a digest, the posting lines go first. The summary lines
always stay.
_When_: 2026-12-21 (spec lane). _Why_: B1 says one message per run. Raman asked for a short summary. The summary lines
already hold the failed count, the discovery failures and the Notion state. The "companies added" footer line keeps
its rule of feature 2 (B9: it shows in a digest once).
_2026-12-21, spec 005: the same shapes, with the line "not checked by experience: <N>" among the summary lines, after
"fit, hidden as applied"._
_2026-12-28, [spec 006](../006-auto-check/spec.md) D9: when the switch is on, two more lines after "not checked by experience":
"automatic check: <state>" and "waiting for your answer: <U>"._
_2026-12-31, [spec 007](../007-radar-health/spec.md) D7, D8: the health line replaces the failing-company footer. When it is due, it is the second line of a
summary-only message and the first footer line of a digest._

**D9 (NEW). The summary goes to Telegram only, and only once.** A summary-only message that Telegram does not accept
is dropped. The run result stays "nothing-new", no failure alert goes out, and the run state records the Telegram
delivery error in its Telegram entry as it does now (feature 1, D12); the macOS entry does not change. The window
does not move. A digest keeps every rule of feature 1 D12:
it counts as sent when one channel delivered it, and its postings are then marked as alerted.
_When_: 2026-12-21 (spec lane). _Why_: B4. A summary is a status, not data that can be lost: the next one covers the
same time.

**D10 (NEW). A run that fails or exits on the lock.** A run that finds a live run on the lock (feature 1, B8) sends
nothing: the holder sends the report. A run with a whole-run failure (feature 1, D11, a stuck run included) sends the
failure alert of feature 1 D7 when it is due (both channels, at most once per 6 hours). When it is not due, the run
sends only to Telegram the fixed failure text of feature 1 D11 for that kind. That text does not change the time of
the last failure alert, and it is dropped when Telegram does not accept it.
_When_: 2026-12-21 (spec lane). _Why_: decision 1 says every scheduled run. A failed run has no numbers, but the fixed
text tells Raman that the radar still runs and still fails. The macOS side keeps the 6-hour rule (D3). Raman confirmed
this at the spec gate on 2026-12-21 (OP1).

**D11 (NEW). The setting `HOURLY_SUMMARY` in `.env` turns the summary off with the value "0", "false" or "off" (any
case). Any other value, an empty value or no setting keeps it on.** Off means the behavior of features 1 to 3 exactly:
no summary-only message, no summary lines in a digest, and no hourly failure text (D10).
_When_: 2026-12-21 (spec lane). _Why_: B6 says "default on, e.g. HOURLY_SUMMARY=0". A typo must not turn the summary
off by surprise.
_2026-12-21, spec 005: summary off still means no summary line. The digest keeps the reason line, which is now a part of
feature 1._

## Requirements _(mandatory)_

### Behaviors (B1–B6, confirmed by Raman on 2026-12-21: "да, всё верно")

- **B1 (one message)**: Every scheduled run MUST send one Telegram message. With nothing new that fits, it is the
  summary. With something new, it is the digest as today, with the summary numbers at its end (D8). D10 covers the
  runs that fail or exit on the lock.
- **B2 (window)**: The summary MUST cover the time since the last report that reached Telegram (after sleep: the whole
  sleep), not one fixed hour, and MUST name the start of that window ("since 22:00") (D4).
- **B3 (numbers)**: The summary MUST hold: companies fetched (ok and failed); new postings seen, and of them dropped
  by location, dropped by role, unclear and fit; fit but hidden as applied ("In progress"); the Notion state; the
  discovery state of today (companies added, failed sources) (D5, D6, D7).
  _2026-12-21, spec 005: new line "not checked by experience: <N>" before the Notion line, part "experience <E>" after
  "role" when E > 0, and T = L + R + E + U + F (spec 005 D21)._
- **B4 (no queue)**: When Telegram fails (no network in a DarkWake), the summary MUST be dropped, not queued. The next
  run MUST send a fresh summary that covers the longer window. A digest with postings MUST keep the retry behavior of
  today (feature 1, D12) (D9).
- **B5 (manual fetch)**: A manual `radar fetch` MUST send nothing, as today.
- **B6 (switch)**: A setting MUST turn the hourly summary off. The default is on (D11).

### Functional Requirements

- **FR-001 (when)**: A scheduled run MUST build the summary after the Notion read and the listing of digest
  candidates (feature 3, FR-003), and send it at the digest step: alone when there is no digest candidate, else at
  the end of the digest. It MUST send before the discovery step (feature 2, D10). The send has the time limit of
  feature 1 D12.
- **FR-002 (no macOS)**: A summary-only message MUST NOT reach the macOS notifier or write an HTML list file (D3). The
  macOS notification and the HTML list file of a digest MUST NOT change.
  _2026-12-31, [spec 007](../007-radar-health/spec.md) D7, D8: the list file has the health line in place of the failing-company footer. The macOS notification
  does not change._
- **FR-003 (lines)**: The summary lines MUST be exactly these, in this order:
  - `companies: <N> ok, <M> failed`
  - `new postings: <T> (location <L>, role <R>, unclear <U>, fit <F>)`
  - `fit, hidden as applied: <H>`: only when the Notion read of this run was ok and H > 0
  - `Notion: ok` | `Notion: failed` | `Notion: off`
  - `discovery today: not run yet` | `discovery today: <A> added` | `discovery today: <A> added, failed: <sources>` |
    `discovery today: failed`

  With no digest candidate, the first line MUST be `job-radar <HH:MM>: nothing new since <start>`. In a digest, the
  summary lines MUST follow the footer lines, after the line `summary since <start>`. `<start>` is `HH:MM` on the same
  local day and `YYYY-MM-DD HH:MM` on an earlier one. `<sources>` lists the fixed names "target list", "HN", "Jobicy",
  "WWR" in that order, joined with ", ". All times are local time.
  _2026-12-21, spec 005: new line "not checked by experience: <N>" before the Notion line, part "experience <E>" after
  "role" when E > 0, and T = L + R + E + U + F (spec 005 D21)._
  _2026-12-28, [spec 006](../006-auto-check/spec.md) D9: when the switch is on, two more lines after "not checked by experience":
  "automatic check: <state>" and "waiting for your answer: <U>"._
  _2026-12-31, [spec 007](../007-radar-health/spec.md) D7: with no digest candidate, a due health line comes after the first line._

- **FR-004 (content)**: The summary MUST hold only fixed words, numbers, local times and the fixed source names. It MUST
  NOT hold a company name, a title, a link, Notion row text or error text. The hidden count H is allowed by constitution IV 2.2.0
  (OP2).
  _2026-12-21, spec 005: holds. Both additions are a number and fixed words._
  _2026-12-31, [spec 007](../007-radar-health/spec.md) D7, D16: a due health line is an exception. It holds company names, counts and times, but no error text._
- **FR-005 (counts)**: T, L, R, U and F MUST come from the set of D5, in the window of D4 (after the start, at or
  before the end), with T = L + R + U + F and H ≤ F. N and M MUST come from this
  run's fetch step (D6). The SQL that counts goes in `src/query` (constitution VII). It reads `role_reason` only to
  split the drops into role and location, and takes the set of drops from `verdict` (constitution XI).
  _2026-12-21, spec 005: new line "not checked by experience: <N>" before the Notion line, part "experience <E>" after
  "role" when E > 0, and T = L + R + E + U + F (spec 005 D21)._
- **FR-006 (window state)**: The run state MUST keep the end time of the window of the last report that reached
  Telegram: the start time of that run (D4). Only a Telegram `ok` answer to a summary-only message or to a digest with summary lines MUST move it.
  A failed send, a manual `radar fetch`, a failure text (D10) and a run with the summary off MUST NOT move it.
- **FR-007 (Telegram limit)**: The summary lines and the line `summary since <start>` MUST count inside the
  4,096-character limit (feature 1, B6 and FR-015). When a digest is too long, the posting lines MUST be cut first, with the
  "and K more" line. The summary lines MUST stay whole.
- **FR-008 (status)**: `radar schedule status` MUST show one more line: "Hourly summary: off", "Hourly summary: on,
  last report <YYYY-MM-DD HH:MM>" (the window end of D4, local time), or "Hourly summary: on, no report yet".
- **FR-009 (count failure)**: When the counts cannot be read, the run MUST NOT fail and MUST NOT send a failure alert. A
  digest MUST go out without the summary lines. With no digest, nothing is sent. The window MUST NOT move.
- **FR-010 (setting)**: `HOURLY_SUMMARY` MUST come from `.env` (D11). `.env.example` MUST list it with an empty value
  and a comment that "0" turns the summary off. The setting MUST be an input of the run, so tests can set it, as the
  other `.env` settings are (feature 1, FR-013).
- **FR-011 (failed runs)**: A run with a whole-run failure MUST follow D10: the failure alert of feature 1 when it is
  due, else the fixed failure text of feature 1 D11 to Telegram only. The time of the last failure alert MUST change
  only when the full failure alert was delivered (feature 1, FR-004).
- **FR-012 (unchanged parts)**: The run result values ("ok", "nothing-new", "failed", "busy"), the digest candidates,
  `alerted_at`, the lock rules and the discovery and Notion steps MUST NOT change.
- **FR-013 (tests)**: Tests MUST use fake channels, fake ATS answers, a fake Notion answer, a fixed clock and the test
  database (feature 1, FR-013). No test sends a real Telegram message. A test MUST check that each summary text holds
  only the lines of FR-003, and a test MUST check the counts against `listNewPostings` with `includeDropped` for the
  same window (story 1, scenario 4). The clock MUST be an input that each test sets per run, so a test can run several
  runs at different times.
- **FR-014 (delivery state)**: Each Telegram send of a scheduled run (digest, summary-only message, failure alert or
  failure text) MUST write its result to the Telegram delivery entry of the run state (feature 1, FR-005), with the
  token removed from the error (feature 1, FR-014). A summary-only message and a failure text MUST NOT change the
  macOS delivery entry.

### Key Entities

- **Report window** (new, in the run state `state.json`): the end time of the window of the last report that reached
  Telegram, which is the start time of that run (D4). The next window starts there.
- **Summary** (computed, not stored): the counts of D5 and D6 for one window, the Notion state of this run, and the
  discovery state of today.
- **Posting** (`postings`): unchanged. The counts read `first_seen_at`, `verdict`, `role_reason`, `baseline` and
  `closed_at`, and `active` of the company.
- **Fetch run** (`fetch_runs`): unchanged. The companies line uses this run's fetch outcomes.
- **Run state** (`state.json`): gets the report window. The Telegram delivery entry now also records summary and
  failure-text sends (FR-014). The Notion result and the discovery state are there now and do not change.

### Components and data

```mermaid
flowchart LR
  env[(".env<br/>HOURLY_SUMMARY<br/>Telegram, Notion settings")]
  launchd["launchd agent<br/>every hour, once after wake"]
  run["scheduled run<br/>(feature 1)"]
  manual["radar fetch (manual)<br/>sends nothing"]
  fetchstep["fetch + scoring<br/>(unchanged)"]
  notionread["Notion read<br/>(feature 3, unchanged)"]
  candidates["digest candidates<br/>+ applied filter"]
  counts["summary counts<br/>first seen in (window start, run start]<br/>location / role / unclear / fit<br/>hidden as applied"]
  build["message<br/>nothing new: summary only<br/>new: digest + summary lines"]
  tg["Telegram<br/>every run that does not exit on the lock"]
  mac["macOS notification + HTML list<br/>new postings only (unchanged)"]
  fail["whole-run failure<br/>alert when due (6 h),<br/>else failure text to Telegram"]
  discovery["daily discovery + same-day retries<br/>(feature 2, after the send)"]
  status["radar schedule status<br/>Hourly summary line"]

  postings[("postings<br/>first_seen_at, verdict,<br/>role_reason, alerted_at")]
  fetchruns[("fetch_runs")]
  state[("run state<br/>report window end,<br/>Notion, discovery, delivery")]

  launchd --> run
  run --> fetchstep
  manual --> fetchstep
  fetchstep --> postings
  fetchstep --> fetchruns
  run --> notionread
  notionread --> candidates
  postings --> candidates
  postings --> counts
  fetchstep -->|this run: ok / failed| counts
  notionread -->|ok / failed / off, hidden| counts
  state -->|window start, discovery today| counts
  candidates --> build
  counts --> build
  env -->|off: features 1-3 as before| build
  build --> tg
  build -->|digest only| mac
  tg -->|ok to summary or digest + summary:<br/>window end = run start| state
  tg -->|every send: delivery result| state
  run -->|after the send| discovery
  discovery --> state
  run --> fail
  fail -->|when due; else failure text if summary on| tg
  fail -->|when due| mac
  state --> status
  env --> status
```

## Constitution Check

- **I (test or eval)**: each behavior B1–B6 and each NEW decision gets a vitest test with fake channels, fake ATS and
  Notion answers and a clock that each test sets per run (FR-013).
- **II (fresh labels)**: does not apply. No embedding, score, ranking or rule changes. The summary only counts verdicts.
- **III (untrusted text)**: the summary holds no posting text and no Notion row text (FR-004). It holds only counts.
- **IV (no secrets or personal data to an API)**: IV says that "a message MUST hold public posting data only: no
  profile, CV or evidence text", with one exception for the note "already applied <date>, <status>".
  - The counts of postings by verdict, the fetch counts, the Notion state word and the discovery line are numbers and
    fixed words about public postings and the radar's own work. They hold no profile, CV or evidence text, like the
    footer lines of features 1 and 2. The spec lane read them as inside IV, and the amendment of
    2026-12-21 (constitution 2.2.0, OP2 (a)) wrote this reading into IV.
  - The count "fit, hidden as applied" comes from Raman's own Notion tracker: how many of his applications are in
    progress for postings of the window. It is the owner's own application data, as the note of spec 003 is.
    Constitution IV 2.2.0 allows this count (amendment of 2026-12-21, OP2 (a)). No other tracker data goes into the summary.
  - The requests do not change: Telegram gets the same token and chat id. No new host.
- **Project `CLAUDE.md`**: its "Verifying" section says that alerts hold public posting data only, plus the note. The same
  addition was made there on 2026-12-21 (OP2 (a)).
- **V (one idea per change)**: the plan must split the work. A possible order:
  1. The count query in `src/query` and the summary text in `src/alert/text.ts`, as pure parts, with tests.
  2. The report window in the run state, the summary-only send, the setting and the status line.
  3. The summary lines in the digest.
  4. The hourly failure text (D10, confirmed at OP1).
- **VI (example data only)**: `.env.example` gets `HOURLY_SUMMARY=` with an empty value (FR-010).
- **VII–IX (layers, transactions, SQL)**: the count SQL reads only and goes in `src/query`, takes a `Db`, and uses `$n`
  parameters for the window (FR-005). No new write SQL. No migration (X does not apply): the window lives in
  `state.json`.
- **XI (one verdict column)**: the counts take the drop set from `verdict`. They read `role_reason` only to split it
  into role and location, never to hide a posting (FR-005).
- **XII (ATS adapters)**: does not apply.
- **XIII (test database only)**: unchanged.
- **What Must Not Change**:
  - Item 2 (baseline): holds. Baseline postings are not counted.
  - Item 3 (only open postings of active companies): holds. The counts read only open postings of active companies.
  - Item 8 (public interfaces): holds. No command changes its name or inputs. `radar schedule status` gets one line
    (FR-008). `radar fetch` keeps its output (B5).

## Changes to Features 1 to 3

This feature changes these rules of the earlier specs. Each change is named here so that the review can check it.
After the spec gate (2026-12-21), a dated line was added to each changed rule, as spec 003 did for feature 1 FR-007.

- **Feature 1, FR-003**: reversed for Telegram while the summary is on. Proposed text: "A run that finds no digest
  candidates MUST send nothing to macOS. When the hourly summary is on (spec 004, D11), it MUST send the summary of
  spec 004 to Telegram. Footer lines alone MUST NOT trigger a digest, and a summary-only message holds no footer
  lines (feature 1 D11, spec 004 D8)." With the summary off, FR-003 stays as it is.
- **Feature 1, FR-007**: Telegram messages may also hold the summary lines and first lines of spec 004 FR-003. Proposed
  text, appended to the list of allowed content: "… the first lines and the summary lines of spec 004 FR-003 (fixed
  words, counts, local times and the fixed discovery source names, with the count of postings hidden as applied), …". The rest stays: no profile
  data, fact text, CV data, error text or file paths. The hidden count is allowed by constitution IV 2.2.0 (OP2).
- **Feature 1, D6**: "No alert when a run finds nothing new" now holds for macOS only. Telegram gets the summary (D1).
- **Feature 1, D7 and FR-004**: the failure alert keeps its 6-hour rule. While it is not due, each failed run sends the
  fixed failure text to Telegram only (D10, OP1).
- **Feature 1, B6 (Telegram content)**: a digest message ends with the summary lines (D8). The "and K more" rule cuts
  posting lines first (FR-007).
- **Feature 1, B1 (`radar schedule status`)**: one more line (FR-008).
- **Feature 1, FR-005 and D12 (run state, delivery entry)**: the run state gets the report window end (FR-006). The
  Telegram delivery entry also records the result of a summary-only message and of a failure text (FR-014). The macOS
  entry changes only on a macOS send, as now.
- **Feature 1, D14 ("no works-again message")**: unchanged. The next summary after a failure is the normal hourly
  report, not an extra message.
- **Feature 2, D7 and FR-001 (amended 2026-12-21, same-day retry)**: unchanged. The retries run after the send, like the
  first attempt. The discovery line reads the state that the retries write: A counts the companies added over all
  attempts of the day, and a source that worked in a retry is not named as failed (D7).
- **Feature 2, D7 and FR-004 (discovery footer lines)**: unchanged in digests. A summary-only message holds none of them.
  The discovery line of D7 is new fixed text that follows feature 2 FR-005 (source names only).
- **Feature 3, D1 ("no minimum count and no filler": "When nothing new fits, nothing is sent. Feature 1 FR-003
  stays")**: its second and third sentences are replaced for Telegram by D1 of this spec (Raman, 2026-12-21), while the
  summary is on. "No minimum count and no filler" stays: a summary holds no posting. The Out of Scope line "any filler
  (D1)" of feature 3 stays true for the same reason.
- **Feature 3, FR-011 and story 1 scenario 5, story 4 scenario 5**: a run whose only candidates are hidden, or whose read
  failed with no candidate, still sends no digest and ends as "nothing-new". It now sends the summary to Telegram.
- **Feature 3, D6 (hidden postings stay unalerted)**: unchanged. A hidden posting counts in H only in the window of its
  first-seen time. When feature 3 D6 later shows it in a digest, it is a posting line and is not counted again (D5).
- **Feature 3, D11 ("Notion failed: applied postings not hidden")**: unchanged in a digest. A summary-only message does
  not hold this line. Its Notion line says "Notion: failed" (D7, D8).
- **Unchanged**: feature 1 D12 (`alerted_at` and delivery of a digest), D13 and D16 (lock), B4 (`radar fetch` sends
  nothing); feature 2 B9 ("companies added" shows once, in a delivered digest: a summary-only message does not reset
  its count), D10 (discovery after the digest step); feature 3 D10 (the read).

## Out of Scope

- A macOS notification for the summary (decision 3).
- Queuing summaries that did not reach Telegram (B4).
- Any change to which postings fit: location and role rules, the Notion filter.
- A separate summary schedule (for example every 3 hours or quiet hours): the summary rides on the hourly run.
- Company names, titles or links in a summary-only message.
- The summary in the HTTP API, the MCP tools or `radar new`.

## Resolved Points

Raman resolved all open points at the spec gate on 2026-12-21, with every recommendation. No point is open.

- **OP1**: Resolved 2026-12-21, Raman: (b). D10 as written: a failed run sends the full failure alert when due, else the
  fixed failure text to Telegram only, every run. macOS keeps the 6-hour rule.
- **OP2**: Resolved 2026-12-21, Raman: (a). Constitution IV gets the proposed text (amendment 2.2.0, MINOR): the hourly
  summary MAY hold the count of postings that the applied filter hid, with no other tracker data. `CLAUDE.md`
  "Verifying" gets the same addition.
- **OP3**: Resolved 2026-12-21, Raman: D4 to D11 are approved as written. FR-008 (the "Hourly summary" status line) is
  kept. FR-009 (a run with no digest and a failed count query sends nothing) is kept.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: With the schedule on, the summary on and Telegram reachable, every scheduled run that does not exit on
  the lock delivers exactly one Telegram message (checked in tests, and in the run state over the first week). This
  assumes OP1 (b), and leaves out a run whose count query fails with no digest (FR-009).
- **SC-002**: A run that finds nothing new sends no macOS notification (checked in tests).
- **SC-003**: For every summary, the counts equal the verdicts of the postings that `listNewPostings` with
  `includeDropped` returns for the same window (D5; checked in a test).
- **SC-004**: After a night of sleep, Raman gets one summary that covers the whole night, not one per missed hour
  (checked in tests with a fake Telegram that fails, then works).
- **SC-005**: No Telegram message in the tests holds content outside feature 1 FR-007 as amended here (checked in
  tests).
- **SC-006**: With `HOURLY_SUMMARY=0`, the messages of every test of features 1 to 3 are the same as before this
  feature.
  _2026-12-31, [spec 007](../007-radar-health/spec.md) D8: except the health line, which replaces the failing-company footer in a digest._

## Assumptions

- launchd starts a scheduled run at every full hour and one missed run on wake (feature 1, D2, D15). A run in a
  DarkWake has no network, so its fetches fail and its Telegram send fails.
- A summary is about 300 characters, so it always fits inside 4,096 characters with the digest header.
- "Since the last sent report" means since the last report that Telegram accepted, not since the last attempt.
- The text format of the summary lines (FR-003) is a spec default. Raman can change the words at the spec gate.
- A summary-only message counts as a Telegram delivery in the run state (feature 1, D12), so `radar schedule status`
  shows its last error as it does for a digest.
