# Feature Specification: More companies

**Feature Branch**: `spec/more-companies`

**Created**: 2026-12-18

**Status**: Approved by Raman on 2026-12-18 (spec gate)

**Input**: User description: "more-companies: discover new companies from official job feeds (HN Who is Hiring,
Jobicy, We Work Remotely) and target-companies.md, match each to a live supported-ATS board, auto-add up to 20 per
run, auto-drop dead ones."

## Summary

The radar watches only the 159 companies in `companies.yaml`, and Raman adds a company by hand with
`radar companies probe <name>`. Only 28 of the 159 companies have an open `ok` posting now, and the radar finds about
13 to 19 new `ok` postings per week. The early-apply alerts of feature 1 help only for companies that the radar
watches, so the list of companies limits the result.

This feature finds new companies once a day. It reads four inputs: the Hacker News "Who is Hiring" thread, the Jobicy
API, the We Work Remotely RSS feed, and Raman's target list from cv_improver. The WWR input is off by default until Raman reads its terms (FR-015). It keeps a company only if the post
passes the existing role and location rules and the company has a live board on a supported ATS. The radar adds up
to 20 such companies per day without approval and fetches them every hour like the others. It drops a company again
when no `ok` posting comes from it for 60 days, or when its board is gone. Raman sees only the `ok` postings in the
digest, plus one footer line that counts the added companies. `radar discover` lists the added companies, and
`radar discover remove <name>` drops one for good.

This is the second of three features (feature 1, decision D1). It builds on the hourly scheduled run, the digest and
the run state of `specs/001-apply-early/spec.md`, and changes none of its decisions. The new sources find companies
only. The radar still reads every posting from the company's ATS board (D2).

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Postings from new relevant companies reach the digest without any work from Raman (Priority: P1)

Once a day, the scheduled run reads the new HN comments, Jobicy items and WWR items. It finds companies whose post fits
Raman's role and location and that hire through a supported ATS. It adds them to the discovered list. The next hourly
run fetches them. Their `ok` postings from the last 14 days go into that run's digest, and the digest footer says how
many companies were added.

**Why this priority**: This is the value of the feature. More watched companies give more `ok` postings, while they
are still fresh.

**Independent Test**: Run the daily discovery step against the test database with saved HN, Jobicy and WWR responses
and a fake probe. Then run one scheduled run with fake ATS responses. Check the discovered list, the baseline flags of
the first fetch, the digest postings and the footer line.

**Acceptance Scenarios**:

1. **Given** an HN comment whose first line is "Acme | Senior Frontend Engineer | Remote (EU)" with the link
   `https://jobs.ashbyhq.com/acme/123`, and the Ashby board `acme` has 12 open postings, **When** the daily discovery
   step runs, **Then** Acme is in the discovered list with ATS `ashby`, board `acme`, source HN, the post title, the
   link to the comment and the comment date.
2. **Given** a Jobicy item for "Globex" with no ATS link in its description, and a probe of "Globex" finds a
   Greenhouse board with 40 postings and a Lever board with 3, **When** discovery runs, **Then** Globex is added with
   the Greenhouse board (the biggest, as `radar companies probe` does now).
3. **Given** an HN comment for "Initech | Android Developer | Remote (EU)", **When** discovery runs, **Then** Initech
   is not added, because the role rule gives "android".
4. **Given** WWR is on and a WWR item for "Hooli" whose text says "US only", **When** discovery runs, **Then** Hooli is not added,
   because the location rule gives `drop`.
5. **Given** a post that passes the rules, but the probe finds no board, or only boards with 0 open postings, **When**
   discovery runs, **Then** the company is not added.
6. **Given** discovery added Acme at 09:05, and Acme's board has `ok` posting A published 3 days ago, `ok` posting B
   published 40 days ago, and `ok` posting C with no publication date, **When** the 10:00 scheduled run fetches Acme
   for the first time, **Then** A and C are not baseline and go into the 10:00 digest, **And** B is stored as
   baseline and never goes into a digest (D6).
7. **Given** discovery added 3 companies at 09:05, **When** the next digest goes out, **Then** its footer has the line
   "3 companies added", **And** the digest after it has no such line unless discovery added more companies in
   between.
8. **Given** discovery added 3 companies and their first fetch finds no `ok` posting, and no other run finds new
   `ok` postings, **When** runs end, **Then** no digest goes out. The footer line waits for the next digest (a footer
   alone never triggers a digest, feature 1 FR-003).
9. **Given** discovery finds 35 companies that pass every check, **When** it adds them, **Then** it adds the 20 with
   the most open postings that pass the role and location rules now, **And** the other 15 are considered again in the
   next daily discovery step.
10. **Given** the WWR switch is off (the default) and the saved WWR feed has a company that passes every check,
    **When** discovery runs, **Then** the radar sends no request to the WWR host, adds no company from WWR, and
    `radar schedule status` shows WWR as "off", **And** HN, Jobicy and the target list run as usual. With the switch
    on, the same feed adds the company.

---

### User Story 2 - Companies from Raman's target list are watched as soon as the list changes (Priority: P2)

Raman keeps a target list of companies in cv_improver. When the file changes, discovery reads the company names from
it and adds each one that has a live board on a supported ATS. These companies skip the post rules, because Raman
chose them.

**Why this priority**: The target list holds 30 companies, and only 9 of them are tracked now. These companies are a
known good fit, but the list is small and changes rarely.

**Independent Test**: Point the target-list setting at a saved example file in a temporary folder. Run discovery
twice, with one file change in between. Use a fake probe.

**Acceptance Scenarios**:

1. **Given** the target list names "Umbrella" in the first column of a table, and a probe finds a live Lever board,
   **When** discovery runs on a day after the file changed, **Then** Umbrella is added with source "target list", and
   no role or location rule runs for it.
2. **Given** the target list did not change since the last discovery step, **When** discovery runs, **Then** it does
   not read the target list again.
3. **Given** the target list names a company that is already in `companies.yaml`, **When** discovery runs, **Then**
   that company is skipped.
4. **Given** the target-list setting is empty or names a file that does not exist, **When** discovery runs, **Then**
   the other three inputs run as usual, **And** `radar schedule status` shows that the target list is off or missing.
   **And** a missing file counts as a failed day of the target-list source (FR-010), an empty setting does not.
5. **Given** the target list names 25 untracked companies with live boards, **When** discovery runs, **Then** it adds
   at most 20 (B5), **And** the next day it reads the file again and considers the other 5, although the file did not
   change (FR-010).

---

### User Story 3 - The discovered list cleans itself (Priority: P2)

An added company that gives no `ok` posting for 60 days leaves the list. So does a company whose board is gone. A
dropped company is not added again for 90 days.

**Why this priority**: Without this, a list that grows by up to 20 companies a day fills with companies that give
nothing. The hourly fetch then gets slower and the failing-company footer gets noisy.

**Independent Test**: Insert discovered companies, postings and `fetch_runs` rows with known dates in the test
database. Run the auto-drop step with a fixed "now" and check which companies are dropped and why.

**Acceptance Scenarios**:

1. **Given** Acme was added 61 days ago and none of its postings ever had verdict `ok` outside the baseline, **When**
   a scheduled run ends its fetch step, **Then** Acme is dropped with the reason "no ok posting in 60 days" and is no
   longer fetched.
2. **Given** Globex was added 100 days ago and its last non-baseline `ok` posting was first seen 20 days ago, **When**
   the auto-drop step runs, **Then** Globex stays, **And** `radar discover` shows 40 days left (D12).
3. **Given** the last 3 fetches of auto-added Initech got the answer "board not found" (HTTP 404), **When** the
   auto-drop step runs, **Then** Initech is dropped with the reason "board gone" (D11).
4. **Given** the network was down for 3 runs and every fetch failed with a connection error, **When** the network
   comes back, **Then** no company is dropped for a dead board (D11).
5. **Given** Acme was dropped 30 days ago, **When** a new HN comment from Acme passes every check, **Then** Acme is
   not added. **And** when the same happens 91 days after the drop, **Then** Acme is added again, and its next fetch
   uses the 14-day rule (D13).

---

### User Story 4 - See what was added and remove a company for good (Priority: P2)

Raman runs `radar discover` and sees each auto-added company: name, board, source, the reason it was added, the
number of `ok` postings so far, and the days left before the auto-drop. `radar discover remove <name>` drops a company,
and the radar never adds it again.

**Why this priority**: Raman does not have to review companies. But sometimes Raman wants to know why a posting
came from an unknown company, or wants to stop a company that is noise.

**Independent Test**: Run `radar discover` and `radar discover remove` against the test database with prepared rows.
Check the output and the stored memory.

**Acceptance Scenarios**:

1. **Given** 3 active auto-added companies, **When** Raman runs `radar discover`, **Then** it prints one line per
   company with name, ATS and board, source, post title, `ok` postings so far and days left, **And** it names Jobicy as
   a source with its required credit.
2. **Given** Acme is auto-added, **When** Raman runs `radar discover remove acme`, **Then** Acme is dropped at once (the
   name match ignores case), its postings leave the digest, search and `radar new`, **And** discovery never adds Acme
   again, by name or by board.
3. **Given** no auto-added company is named "Foo", **When** Raman runs `radar discover remove Foo`, **Then** the
   command prints that no auto-added company has that name, changes nothing and exits with a non-zero code.
4. **Given** Raman runs `radar discover remove` for a company in `companies.yaml`, **When** the command runs, **Then**
   it changes nothing and says that the company is in `companies.yaml` and Raman must edit that file (D9).
5. **Given** a post title that contains a line break and the character U+202E, **When** `radar discover` prints it,
   **Then** each of these characters shows as one space.

---

### User Story 5 - A discovery problem never stops the alerts (Priority: P3)

When a source is down or changes its format, the hourly fetch and the digest work as usual. `radar schedule status`
shows the last discovery result of each source. When a source fails 3 days in a row, the digest footer says so.

**Why this priority**: Feature 1 made the alerts the core value (feature 1, D7: a silent schedule is the worst
outcome). Discovery must not put the alerts at risk.

**Independent Test**: Run scheduled runs with a fake source that fails, and with one that answers with an unknown
format. Check the run result, the state file, the alerts the fake channels get, and the footer.

**Acceptance Scenarios**:

1. **Given** Jobicy answers HTTP 500, **When** the daily discovery step runs, **Then** HN, WWR and the target list
   still run, **And** the run result is the same as without discovery, **And** no failure alert goes out.
2. **Given** HN failed in the discovery steps of the last 3 days, **When** the next digest goes out, **Then** its footer
   has the line "discovery: HN failed 3 days in a row".
3. **Given** the discovery step of today already ran at 09:05, **When** the 10:00 and 11:00 runs start, **Then** they
   do not run discovery.
4. **Given** the Mac slept from 08:00 to 11:30, **When** the first run after wake starts, **Then** it runs discovery,
   because it is the first run after 09:00 today.
5. **Given** Raman runs `radar fetch` by hand, **When** it ends, **Then** it ran no discovery, **And** it fetched the
   auto-added companies too (D8).

---

### Edge Cases

- **One HN comment lists several roles** ("Frontend, Backend, ML"): the role rule runs on the first line without the
  company part (B2), as on a posting title. The rule keeps an own-stack word next to an off-stack one, so the comment
  passes. A first line with "Manager" in it fails, also when it lists a frontend role too. The spec accepts these
  misses: the rules do not change in this feature (constitution II).
- **The company name in the post is not the board name** ("Acme (YC S20)", "Acme Inc."): the probe tries slugs made
  by the existing slug rules (`slugCandidates`). A miss means that the company is not added. A link to a supported ATS
  in the text avoids the probe.
- **The probe finds an unrelated board with the same slug**: the radar adds the wrong company. Its postings rarely
  pass the rules, so the 60-day rule drops it. `radar discover remove` drops it at once.
- **Two posts name the same company on the same day** (HN and Jobicy): the radar adds it once and stores the first
  source it processed. Sources run in a fixed order: target list, HN, Jobicy, WWR. The other post counts as processed.
- **A company is in the target list and in an HN post on the same day**: the target list runs first, so the company
  is added with source "target list" and needs only a live board. The HN comment counts as processed (B4).
- **A company moves to another ATS**: the old board answers "board not found", and after 3 such fetches the company is
  dropped with "board gone" (D11). The 90-day block of B7 covers the name too, so discovery finds the new board 90 days
  later at the earliest. Raman can add it at once with `radar companies probe`. If the old board stays live with 0
  postings, the 60-day rule drops it.
- **An ATS answers an unknown board with an empty list, not with 404**: the dead-board rule never counts it, and the
  60-day rule drops the company.
- **The same company appears under two names that give the same board**: the board check of B4 finds it.
- **A post links to a supported ATS, but the board in the link has 0 open postings**: the company is not added (B3).
  The item counts as processed.
- **A probe or a board check fails with a network error**: the item does not count as processed. The next daily step
  tries it again.
- **The HN thread of the new month is not out yet on the 1st**: discovery reads the thread of the current month only.
  On the day it is not found, HN counts as "no new items", not as a failure. Comments added to last month's thread
  after its last daily step are not read (D7: current month only).
- **An HN comment is deleted or edited later**: the radar processes each comment once and does not read it again.
- **Raman adds an auto-added company to `companies.yaml` by hand**: the hand list wins (D9). The company keeps its
  postings and history, leaves `radar discover`, and is never auto-dropped.
- **Raman takes a company out of `companies.yaml`**: discovery never adds it (D9).
- **`companies.yaml` is missing or lists no company**: the run is a whole-run failure, as in feature 1 (D11 there).
  Auto-added companies do not change this rule, and discovery does not run in that run.
- **The first fetch of an auto-added company fails**: no baseline is set. The 14-day rule applies to its first
  successful fetch.
- **A posting has a publication date in the future**: it counts as published in the last 14 days.
- **An auto-added company's postings appear in a manual `radar fetch` first**: the same 14-day rule applies, because
  the rule belongs to the first successful fetch, not to the scheduled run. The postings go into the next scheduled
  digest (feature 1, B4).
- **An ATS outage fails every board on that ATS for hours**: the dead-board rule counts only "board not found"
  answers, so the outage drops nothing (D11). The failing-company footer of feature 1 shows these companies after 3
  failed fetches, as for hand-added companies.
  _2026-12-31, [spec 007](../007-radar-health/spec.md) D1, D5, D8: the health line replaces the footer. It names these companies after 24 hours, for 7
  days._
- **A discovery step takes very long** (many probes, slow hosts): the step stops after 20 minutes, or 50 minutes after
  the run started (D10). The items it did not reach wait for the next day. The next hourly run finds the lock free,
  and a run with discovery never reaches the 2-hour stuck-lock limit (feature 1, D16).
- **A company is dropped, and its last fetch is the one that failed**: it leaves the failing-company footer at once,
  because the footer names only active companies (feature 1, FR-015).
  _2026-12-31, [spec 007](../007-radar-health/spec.md) D8: the health line replaces the footer. The company leaves it at once too._
- **The clock moves or the time zone changes**: "today" and "after 09:00" use local time. A change can skip one day's
  discovery or run it twice. A second run in one day finds only items that are not processed yet, so it adds no
  duplicate.
- **The list has many auto-added companies**: each hourly run fetches more boards. A company with no `ok` posting
  leaves after 60 days, so the list keeps only the added companies that give `ok` postings, plus at most 60 days of
  new ones.

## Decisions

Raman approved D1 to D7 in the grill on 2026-12-18. The bold text of D1 to D7 follows the restored grill record.
The grill recorded a reason only for D2 and D5 ("Raman" for the others). The other _Why_ lines are the spec
lane's reading. D8 to D13 are **NEW**: the spec lane added them on 2026-12-18 to close gaps that the grill left
open. Raman approved D8 to D13 as written at the spec gate on 2026-12-18.

**D1. Sources other than ATS boards are allowed only through an official public API or feed whose terms allow
automated use, with credit where the source asks for it.** Out: HTML scraping, LinkedIn in any form, and sites
without an official API (justjoin.it, nofluffjobs, pracuj.pl, Wellfound, Welcome to the Jungle, Workday cxs).
_When_: 2026-12-18. _Why_: Raman's boundary. It matches the README rule for ATS sources ("no scraping").

**D2. The new sources are for discovery only.** They find companies with a supported-ATS board. The radar then
fetches each company from its ATS like any other. No posting from a job board goes into the digest in this feature.
_When_: 2026-12-18. _Why_: the gap is relevant companies. This keeps the early timing, the adapter shape and the
digest as they are.

**D3. Discovery has four inputs:** the HN "Who is Hiring" thread (monthly), the free Jobicy API (`geo=europe` and a
keyword), the We Work Remotely full-stack RSS feed, and the cv_improver target list (read from the local disk).
Board match: a supported-ATS link in the text first, else a probe by company name. No paid Jobicy key.
_When_: 2026-12-18. _Why_: the research lane found these to be the official sources that fit (Dec 2026: HN had 233
posts, 22 with the role and EU remote, 15% with a supported-ATS link). The others had a low fit or no official API.

**D4. A company qualifies only if all of these are true:**

- The source post passes the existing role and location rules (`ok` or `unclear`) on its title and text.
- Its board is live with at least one open posting.
- It is not tracked, and it was not removed before.

The radar keeps the reason (source, post title, board, open postings, how many pass the
rules now). Target-list companies skip the post rules but need a live board.
_When_: 2026-12-18. _Why_: the same rules that make a posting `ok` also tell whether a company hires for Raman's role
and place.

**D5. Discovery adds companies by itself, with no approval.** A company that passes D4 is added and fetched every
hour like the others. Raman sees only its `ok` postings in the digest. Discovered companies live in a separate list,
never in the hand-written `companies.yaml`. An auto-added company with no `ok` posting within 60 days is dropped. At
most 20 new companies per discovery run. `radar discover` lists what was added and why. `radar discover remove <name>`
drops one for good. The digest footer gets one line when companies were added.
_When_: 2026-12-18. _Why_: Raman: "I check postings, not companies."

**D6. First fetch of an auto-added company (discovery or target list): its `ok` postings published in the last 14
days go into the next digest. Without a publication date, the first-seen date (= today) counts, so they count as
new. Older `ok` postings are baseline.** Hand-added companies keep the current baseline rule.
_2026-12-23, Raman: `radar check` also takes the baseline postings, and one that fits goes into a digest (spec 005
D12, D23)._
_When_: 2026-12-18. _Why_: the post that got a company found is usually fresh and relevant, and the current baseline
rule would hide it. The 14-day limit keeps old postings out of the digest.

**D7. Discovery runs once a day inside the hourly schedule, in the first run after 09:00 local time.** It reads the
new comments of the current month's HN thread, Jobicy, WWR, and the target list only when its file changed. A
discovery failure never fails the fetch run and sends no failure alert. `radar schedule status` shows it. A source
that fails 3 days in a row gets a digest footer line.
_When_: 2026-12-18. _Why_: the sources change slowly (HN once a month, the feeds a few items a day). The scheduled run
already exists, so discovery needs no second launchd agent.
_Amended 2026-12-21: a step with a failed source is retried in the next scheduled runs of the same day; Raman._
_Amended 2026-12-23 (T68): a step that the deadline cut also runs again the same day, while the daily limit is not
reached. A sleeping Mac wakes for a few seconds at a time, so one step reaches only a few items._
_Amended 2026-12-23 (T73): a scheduled run holds off idle sleep with `caffeinate` for at most 30 minutes. macOS ignores
this in a dark wake._

**D8 (NEW). The discovered list and its memory live in the database. The scheduled run and the manual `radar fetch`
both fetch `companies.yaml` plus the active discovered companies.** The list holds each added company with its
source and reason, its state (active, dropped, removed), and the dates. The memory of processed source items and the
target-list file hash live there too. `markActiveCompanies` keeps active every company that is in `companies.yaml` or
active in the discovered list.
_When_: 2026-12-18 (spec lane). _Why_: `markActiveCompanies` in `src/collect/fetch.ts` now marks inactive every
company that is not in `companies.yaml`. Without this rule, the next manual `radar fetch` would hide all auto-added
companies. The database already holds `companies`, `postings` and `fetch_runs`, which the auto-drop rules read.

**D9 (NEW). The hand list wins.** Discovery never adds, drops or lists a company that is in `companies.yaml`. When
Raman adds an auto-added company to `companies.yaml`, its discovered entry ends, and the company keeps its postings
and history. A company that was in `companies.yaml` and that Raman took out counts as removed for B4.
`radar discover remove` refuses a company from `companies.yaml`.
_When_: 2026-12-18 (spec lane). _Why_: D5 says that discovery never edits `companies.yaml`. A company that Raman took
out of the hand list is a "no", and discovery must not undo it.

**D10 (NEW). The discovery step runs after the digest step of the scheduled run. The companies it adds get their
first fetch in the next scheduled run.** The step runs in the first scheduled run after 09:00 local time that has
no whole-run failure (feature 1, D11). A failed digest delivery does not stop it. It runs once per local day: a step
that failed counts as today's step. It stops after 20 minutes, or 50 minutes after the run started, whichever comes
first. The items it did not reach wait for the next day (_amended 2026-12-23_: for the next run; target names already
tried wait behind the names not tried yet, the longest waiting first). The run holds the run lock until discovery ends, so a manual
`radar fetch` in that time is refused as in feature 1 (D13 there). A manual `radar fetch` never runs discovery. The
auto-drop step runs in every scheduled run, after the fetch step and before the digest.
_When_: 2026-12-18 (spec lane). _Why_: D7 says when discovery runs but not where in the run. After the digest,
discovery cannot delay the digest of its own run. The 50-minute stop frees the lock before the next hourly start
(feature 1, D15), so discovery cannot make the next run exit on a held lock and delay its alerts by one hour. Both
limits keep the run far from the 2-hour stuck-lock limit (feature 1, D16). The auto-drop runs before the digest, so a
dropped company does not show in the failing-company footer.
_2026-12-31, [spec 007](../007-radar-health/spec.md) D8, FR-002: the health line replaces the footer. The run finds the problems after the auto-drop, so the
reason holds._

**D11 (NEW). Only a "board not found" answer counts toward the dead-board rule of B7.** A fetch counts as failed for
this rule only when the ATS answered HTTP 404 or 410. A time-out, a connection error or a 5xx answer does not count.
_When_: 2026-12-18 (spec lane). _Why_: during a network outage, every fetch fails. With a plain count of failed fetch
runs, 3 hours offline would drop every auto-added company. Feature 1 shows such companies in the failing-company
footer, so nothing goes silent.
_2026-12-31, [spec 007](../007-radar-health/spec.md) D1, D5, D8: the health line replaces the footer. It names such a company after 24 hours, for 7 days. After
that, `radar health` still shows it._

**D12 (NEW). The 60-day clock of B7 starts again with each `ok` posting.** An auto-added company is dropped when 60
days pass with no new `ok` posting. The clock starts at the later of two dates: the day the company was added, or the
first-seen date of its latest non-baseline posting with verdict `ok`. `radar discover` shows the days left from this
clock.
_When_: 2026-12-18 (spec lane). _Why_: D5 says "no `ok` posting within 60 days". With a clock that never starts
again, a company with one `ok` posting in its first week would stay forever, and the list would only grow. Raman must
check this reading.
_2026-12-21, spec 005: the words stay, and `ok` follows spec 005 D11. A posting that the check rejects no longer keeps a
discovered company in the list. One that it finds good does. The rules for discovery posts do not change._

**D13 (NEW). The 14-day rule applies to the first successful fetch after each add, also after a re-add.** After a
company comes back (91 days or more after a drop), its first successful fetch marks as baseline each posting that is
new to the database and was published more than 14 days ago. Postings that the database already has keep their
flags. "`ok` postings so far" in `radar discover` counts the company's non-baseline postings with verdict `ok`, open
or closed.
_When_: 2026-12-18 (spec lane). _Why_: an inactive company is not fetched. On its return, every posting that opened in
the 90 days or more would be new, and up to 3 months of old postings would reach the digest.
_2026-12-21, spec 005: the words stay, and `ok` follows spec 005 D11. A posting that the check rejects no longer keeps a
discovered company in the list. One that it finds good does. The rules for discovery posts do not change._

## Requirements _(mandatory)_

### Behaviors (B1–B10, confirmed by Raman on 2026-12-18)

- **B1 (read)**: Discovery MUST read four inputs, and MUST send requests only to official API or feed hosts:
  - HN: the comments of the current month's "Who is Hiring" thread. The company is taken from the first line of the
    comment, and ATS links from the comment text.
  - Jobicy and WWR: each item's company name, title and text, and ATS links in the description.
  - The target list (`target-companies.md` in cv_improver): company names.
- **B2 (relevance)**: For each source post, discovery MUST run the existing role rule (`roleMismatch` in
  `src/enrich/role.ts`) on the post title and the location rule (`classifyLocation` in `src/enrich/location.ts`, with
  the spoken languages from `profile.yaml`) on the inputs in the table below. These are the two rules that make the
  `verdict` column of a posting. A post passes when the role rule gives no mismatch and the location verdict is `ok`
  or `unclear` (D4). Target-list companies MUST skip this check. The inputs of each source:

  | Source | Title (role rule)                                        | `location`              | `remote` | `text`            |
  | ------ | -------------------------------------------------------- | ----------------------- | -------- | ----------------- |
  | HN     | the first line without its first part (the company name) | the same as the title   | `null`   | the whole comment |
  | Jobicy | the item's job title                                     | the item's region field | `true`   | the item's text   |
  | WWR    | the item title without the "Company:" prefix             | the item's region field | `true`   | the item's text   |

  An HN comment has no title field. Its first line ("Acme | Senior Frontend Engineer | Remote (EU)") holds the role
  and the place. The company part is left out, so that a company name such as "Field Nation" or "Acme Data" does not
  fail the role rule. Jobicy and WWR list remote jobs only, so `remote` is `true`. The plan names the exact feed
  fields.

- **B3 (board match)**: A link to a supported ATS in the post MUST give the ATS and the board. Without such a link,
  discovery MUST probe the company name with `probe` (`src/collect/probe.ts`). The board MUST be live with at least one
  open posting. When the probe finds several boards, discovery MUST take the biggest one, as `probe` sorts them now.
- **B4 (dedupe)**: Discovery MUST skip a company whose ATS and board, or whose name (case and outer spaces ignored),
  is already tracked (`companies.yaml` or the active discovered list), was removed (`radar discover remove`, or taken
  out of `companies.yaml`, D9), or was dropped less than 90 days ago.
- **B5 (add)**: One discovery step MUST add at most 20 companies. When more qualify, it MUST add those with the most
  open board postings that pass the role and location rules now (verdict `ok`). Ties go to the newer source post, then
  to the company name in alphabetical order, so the result does not depend on the order of the sources.
  Companies over the limit MUST be considered again in the next discovery step. Each added company MUST be stored
  with its source, post title, post link and post date.
- **B6 (first fetch)**: The first successful fetch of an auto-added company MUST store as baseline only the postings
  that were published more than 14 days before the fetch. Postings without a publication date, and postings published
  in the last 14 days or in the future, MUST be stored as new (D6, D13). Hand-added companies MUST keep the current
  rule: their first fetch is all baseline. D6 names `ok` postings. The date rule also covers the other postings of
  that fetch: they never reach the digest (feature 1, B3), and the fresh `unclear` ones show in `radar new` like
  those of any other company.
- **B7 (auto-drop)**: The radar MUST drop an auto-added company when 60 days pass with no new `ok` posting (D12), or
  when its last 3 fetches in a row got "board not found" (D11). A dropped company MUST NOT be added again for 90 days.
  A company removed with `radar discover remove` MUST never be added again.
  _2026-12-21, spec 005: the words stay, and `ok` follows spec 005 D11. A posting that the check rejects no longer keeps
  a discovered company in the list. One that it finds good does. The rules for discovery posts do not change._
- **B8 (CLI)**: `radar discover` MUST list the active auto-added companies. Each line shows name, ATS and board,
  source, reason (post title and link), `ok` postings so far (D13) and days left before the auto-drop.
  `radar discover remove <name>` MUST drop the named company for good. It works on an active or a dropped auto-added
  company. A dropped or removed company MUST become inactive at once. Its postings then leave the digest candidates,
  `radar new`, search and the API (constitution, "What Must Not Change" item 3).
- **B9 (footer)**: The first digest after a discovery step that added companies MUST have the footer line
  "N companies added", where N counts the companies added since the last digest that showed this line.
- **B10 (safety)**: Post text MUST be treated as untrusted data (constitution III):
  - A company name becomes a probe slug only through `slugCandidates` (letters a-z, digits, `-`).
  - The radar MUST NOT run or open any text from a post. From a supported-ATS link, it only reads the ATS and the
    board. It then calls the adapter's own API endpoint (README "Sources"), never the link itself.
  - Requests to the sources MUST carry only fixed search keywords from the discovery settings. They MUST NOT carry any
    text from `profile.yaml`, fact files or the CV (constitution IV).
  - `radar discover` MUST name the sources that ask for credit (Jobicy).

### Functional Requirements

- **FR-001**: The daily trigger MUST follow D7 and D10. It runs in the first scheduled run after 09:00 local time that
  has no whole-run failure, once per local day, after the digest step. It stops after 20 minutes, or 50 minutes after
  the run started, whichever comes first.
  _Amended 2026-12-21 (D7)_: when a source result is failed or missing, or target-list probes got no answer, the next
  scheduled runs of the same local day run the step again until every source is ok, none or off, or the day ends.
  Sources that succeeded today are not read again. The 20-company cap counts across all attempts of the day. A source
  that fails and then succeeds the same day ends the day as ok and adds no failed day. A manual `radar fetch` does not
  run discovery.
  _Amended 2026-12-23 (T68)_: items that the deadline cut also count for another attempt. No attempt is asked for when
  the daily limit is reached. `radar schedule status` shows how many target names were tried.
- **FR-002**: A discovery failure MUST NOT change the run result, MUST NOT send a failure alert, and MUST NOT stop the
  digest. A failure of one source MUST NOT stop the other sources. A source fails when its request fails or its answer
  cannot be read. A probe failure for one company is not a source failure.
- **FR-003**: The run state (`state.json` of feature 1) MUST hold, for each source, the time and result of its last
  discovery step and its count of failed days in a row. `radar schedule status` MUST show them. It MUST show "off"
  when the target-list setting is empty, and "missing" when the file does not exist.
- **FR-004**: When a source failed in the discovery steps of 3 days in a row, every digest MUST have the footer line
  "discovery: <source> failed N days in a row" until the source works again. Feature 1 rules apply to all footer
  lines: a footer alone never triggers a digest (FR-003 there), and footer lines count inside the 4,096-character
  Telegram limit (FR-015 there).
- **FR-005**: Footer lines MUST hold only fixed text, numbers and the fixed source names (HN, Jobicy, WWR, target
  list). They MUST NOT hold company names, post text or error text.
- **FR-006**: The radar MUST process each source item once. An item counts as processed when discovery added its
  company, or found that it does not qualify. An item stays unprocessed after a network error in its probe or board
  check, and when the 20-company limit or the 20-minute limit cut it.
  _Amended 2026-12-23 (T68)_: an unknown Traffit (503), BambooHR (not JSON) or Recruitee (403) board is "no board", not a
  network error. After a host answers 429, the step asks it no more.
- **FR-007**: From a source item, the radar MUST store only the company name, the post title, the link to the post,
  the post date and the source. It MUST NOT store the poster's user name, e-mail addresses or other contact data. The
  company name and the post title MUST be cut to 120 characters.
- **FR-008**: `radar discover` MUST print post titles and company names with the cleanup of feature 1 D10: line
  breaks, tabs, other control characters and Unicode direction marks become one space. The digest already treats the
  company name this way.
- **FR-009**: A link gives a board only when it is an `https` link whose host is a known host of a supported ATS
  (for example `jobs.ashbyhq.com`, `jobs.lever.co`, `{board}.recruitee.com`, `{board}.teamtailor.com`), compared on
  the whole host, so that `jobs.ashbyhq.com.example.net` does not match. The board MUST match the board form of its
  ATS (the plan lists one pattern for each of the 10 ATS in `ADAPTERS`). Teamtailor custom domains are not accepted
  from links. A link that does not match MUST be ignored, and the radar then probes the company name. When a post has
  links to several boards, the radar takes the first one that matches.
- **FR-010**: The target list MUST be read from a local path in a setting. Company names come from the first column of
  the Markdown tables in the file. Header and separator rows are skipped. An empty setting turns this input off. The
  repository MUST ship only an empty example value (constitution VI). When the setting names a file that does not
  exist (for example after a rename), or a file with no company names, the target-list source fails for that day
  (FR-003, FR-004), so a rename shows in the footer after 3 days. Each name is a source item (FR-006). The radar
  stores the file hash only when every name of the file is processed, so names cut by the 20-company or the
  20-minute limit are read again the next day although the file did not change.
- **FR-011**: The search keywords and the Jobicy region MUST come from fixed discovery settings with a committed
  default (for example `react`, `typescript`, `frontend`). They MUST NOT be built from `profile.yaml`.
- **FR-012**: The existing commands MUST keep their names and inputs (constitution, "What Must Not Change" item 8). The
  new commands are `radar discover` and `radar discover remove <name>`. `radar fetch` keeps its output, and it now also
  fetches the active auto-added companies (D8).
- **FR-013**: Tests MUST use saved responses for HN, Jobicy and WWR in `test/fixtures/`, a fake probe, fake ATS
  responses and a fixed "now". No test reaches the network. The saved responses MUST hold example data only: no real
  e-mail addresses or user names (constitution VI). The settings, the target-list path, the clock and the fetch
  function MUST be inputs to the discovery step, so that tests can replace them.
- **FR-015**: The WWR source MUST be off by default, set by a discovery setting with a committed default of off. When
  it is off, the radar MUST NOT request the WWR feed, and `radar schedule status` MUST show WWR as "off" (as for an
  empty target-list setting). A source that is off does not count as failed (FR-004). The WWR parser and its tests
  with saved responses are built as for the other sources. Raman turns the switch on only after he reads the WWR
  terms (D1).
- **FR-014**: The schema changes for D8 MUST come in a new migration (`0011_…`) with a `-- Down Migration` section
  (constitution X).

### Key Entities

- **Discovered company** (new, in the database): a company that discovery added. It holds the ATS and board (they join
  `companies` on `(ats, board)`), the name, the source, the post title, link and date, the time it was added, its state
  (active, dropped, removed), and when and why it was dropped. A row that is active makes its `companies` row active.
- **Discovery memory** (new, in the database): the source items already processed (source and item id), and the hash
  of the target-list file at its last read. A dropped or removed discovered company is also memory: it stops B4 from
  adding the company again.
- **Company** (`companies`): unchanged columns. `active` is now true for a company in `companies.yaml` or in the
  active discovered list (D8).
- **Posting** (`postings`): unchanged columns. For an auto-added company, the first successful fetch sets `baseline`
  by the 14-day rule (B6).
- **Fetch run** (`fetch_runs`): unchanged. The dead-board rule reads the last 3 rows of a company and needs to know
  whether each failure was "board not found" (D11). The plan decides how that answer is recorded (from the stored
  error, or a new column in the D8 migration).
- **Run state** (`state.json`, outside the database): gets the last discovery result per source, the failed days in a
  row per source, the day of the last discovery step, and the count of added companies that no digest showed yet.
- **Source item**: one HN comment, one Jobicy item or one WWR item. It is untrusted input.

### Components and data

```mermaid
flowchart LR
  subgraph inputs["four inputs: official API or feed only"]
    hn["HN Who is Hiring<br/>current month thread"]
    jobicy["Jobicy API<br/>geo=europe, fixed keywords"]
    wwr["WWR full-stack RSS"]
    target["target list<br/>local file, read when changed"]
  end

  launchd["launchd agent<br/>every hour"]
  run["scheduled run<br/>(feature 1)"]
  fetch["fetch and sync<br/>companies.yaml + active discovered"]
  first["first fetch of an auto-added company<br/>14-day rule: older = baseline"]
  autodrop["auto-drop<br/>60 days no ok, or 3x board not found"]
  digest["digest<br/>(feature 1)"]
  footer["footer lines<br/>N companies added<br/>discovery: source failed N days"]
  trigger["daily trigger<br/>first run after 09:00, once a day,<br/>after the digest, 20 min limit,<br/>stop by minute 50 of the run"]
  extract["extract<br/>company name, title, text, ATS links"]
  rules["relevance rules<br/>role + location: ok or unclear<br/>(target list skips)"]
  dedupe["dedupe<br/>name or ats+board"]
  match["board match<br/>ATS link, else probe by name<br/>live, at least 1 open posting"]
  rank["rank and cap<br/>20 per day, most ok postings first"]
  ats["public ATS APIs"]
  cli["radar discover<br/>radar discover remove"]
  status["radar schedule status"]

  yaml[("companies.yaml<br/>hand list, never edited")]
  discovered[("discovered companies<br/>active / dropped / removed")]
  memory[("discovery memory<br/>processed items, list hash")]
  companies[("companies<br/>active")]
  postings[("postings<br/>baseline")]
  fetchruns[("fetch_runs")]
  state[("run state<br/>per-source result, added count")]

  launchd --> run
  run --> fetch
  yaml --> fetch
  discovered --> fetch
  fetch --> ats
  fetch --> companies
  fetch --> fetchruns
  fetch --> first
  first --> postings
  run --> autodrop
  fetchruns --> autodrop
  postings --> autodrop
  autodrop --> discovered
  run --> digest
  postings --> digest
  state --> footer
  footer --> digest
  run --> trigger
  trigger --> extract
  hn --> extract
  jobicy --> extract
  wwr --> extract
  target --> extract
  extract --> rules
  rules --> dedupe
  yaml --> dedupe
  discovered --> dedupe
  memory --> dedupe
  dedupe --> match
  match --> ats
  match --> rank
  rank --> discovered
  rank --> memory
  trigger -->|result per source, added count| state
  cli --> discovered
  discovered --> companies
  state --> status
```

## Constitution Check

- **I (test or eval)**: each behavior B1–B10 and each NEW decision gets a vitest test with saved source responses, a
  fake probe, fake ATS responses and a fixed clock (FR-013).
- **II (fresh labels)**: does not apply. The feature reuses the role and location rules without a change, and changes
  no embeddings, scores or ranking. It only changes which companies the radar fetches.
- **III (untrusted text)**: resolved on 2026-12-18 (OP2): amendment 2.0.0 says that source text (HN comments, Jobicy
  and WWR items, the target list) is untrusted input, like posting text. B10, FR-005, FR-007, FR-008 and FR-009. Post text is data. Links are parsed, never opened.
  The footer carries no source text.
- **IV (no secrets or personal data to an API)**: discovery requests carry fixed keywords and no credential (no paid
  Jobicy key). Probe requests carry a slug made from a company name, as `radar companies probe` does now. Resolved on
  2026-12-18 (OP4): constitution amendment 2.0.0 lists the outbound source hosts in IV: the HN Firebase API, the
  Algolia HN Search API, the Jobicy API and the WWR RSS feed.
- **V (one idea per change)**: the plan must split the work. A possible order:
  1. The migration, and the discovered list in `markActiveCompanies`.
  2. The 14-day first fetch.
  3. One task per source parser, with its saved response.
  4. Board match and dedupe.
  5. The daily step in the scheduled run, with state and footer.
  6. Auto-drop.
  7. `radar discover`.
- **VI (example data only)**: the target-list path is a local setting with an empty example value (FR-010). The saved
  source responses hold no real contact data (FR-013).
- **VII–X (layers, transactions, SQL, migrations)**: resolved on 2026-12-18 (OP1): the discovery code lives in
  `src/collect`, which already holds the company list and the probe. There is no new folder, so VII and VIII do not
  change. Amendment 2.0.0 adds a note to the code map. The SQL that only reads (the `radar discover` list) goes in
  `src/query`. The scheduled run owns the transactions. The migration is `0011` with a down section (FR-014).
- **XII (one shape for every ATS adapter)**: resolved on 2026-12-18 (OP2): no new shape for sources. Discovery
  sources are not ATS adapters, and XII does not cover them. Requests still go only through `getJson` or `getText`
  in `http.ts` with an injected fetch function (FR-013). No ATS adapter changes in this feature.
- **XIII (test database only)**: unchanged. Discovery tests run inside `BEGIN … ROLLBACK`.
- **What Must Not Change**:
  - Item 1 (a failed fetch never closes postings): unchanged.
  - Item 2 (the first successful fetch is baseline): resolved on 2026-12-18 (OP3). B6 and D13 add an exception to
    this item: for an auto-added company, the first successful fetch after each add marks as baseline only the
    postings that are new to the database and were published more than 14 days ago (the 14-day exception).
    Amendment 2.0.0 (MAJOR) writes the exception into item 2.
  - Item 3 (only open postings of active companies): holds. Auto-added companies are active until a drop or a remove.
  - Item 8 (public interfaces): holds (FR-012). `radar fetch` keeps its name, inputs and output.

## Out of Scope

- Job-board postings in the digest (D2). The radar reads postings only from ATS boards.
- The paid Jobicy key, Polish job boards and other sites without an official API, Workday, and HTML scraping (D1).
- Edits to the hand-written `companies.yaml`, and an approval step for added companies (D5).
- Changes to matching, scores or the role and location rules (feature 3).
- A fix for the 2 dead boards in the hand list (Skelar and Cursor, both Ashby). Raman edits `companies.yaml`.
- A command that starts discovery by hand. Discovery runs only in the daily step.
- Sources with a low fit: Remotive, RemoteOK, Arbeitnow, Adzuna and Himalayas (research lane, 2026-12-18).

## Resolved Points

Raman resolved all open points at the spec gate on 2026-12-18. No point is open.

- **OP1**: the discovery code lives in `src/collect`. No new folder. The constitution code map gets a note
  (amendment 2.0.0).
- **OP2**: no new XII shape for sources. Constitution III (amendment 2.0.0) says that source text is untrusted input.
- **OP3**: "What Must Not Change" item 2 gets the 14-day exception for auto-added companies (amendment 2.0.0, MAJOR).
- **OP4**: constitution IV (amendment 2.0.0) lists the outbound source hosts: the HN Firebase API, the Algolia HN
  Search API, the Jobicy API and the WWR RSS feed.
- **OP5**: the WWR source is built and tested with saved responses but is off by default (FR-015, scenario 10). Raman
  turns it on after he reads the WWR terms.
- **OP6**: D8 to D13 are approved as written (2026-12-18).

## Success Criteria _(mandatory)_

Baseline from the funnel facts (2026-12-18):

- 159 companies. 28 of them have at least one open `ok` posting.
- 76 open `ok` postings.
- About 13 to 19 new `ok` postings per first-seen week. Weeks 47 to 51 gave 28, 1, 15, 13 and 19, and weeks 47 and 49
  include baseline spikes.

### Measurable Outcomes

- **SC-001**: In weeks 3 to 6 after discovery starts, the radar finds on average at least 20 new non-baseline `ok`
  postings per first-seen week, up from 13 to 19.
- **SC-002**: 30 days after discovery starts, at least 35 companies have at least one open `ok` posting, up from 28.
- **SC-003**: Of the companies that discovery added more than 60 days ago, at least 25% gave at least one non-baseline
  `ok` posting. In the hand list, 18% of the companies (28 of 159) have an open `ok` posting now.
- **SC-004**: No scheduled run fails, and no failure alert goes out, because of discovery (checked in the tests and in
  the run state over the first 4 weeks).
- **SC-005**: No discovery step adds more than 20 companies. No company is added whose board had 0 open postings on the
  day it was added.
- **SC-006**: No posting published more than 14 days before its company was added reaches a digest (checked in the
  tests and with `radar lag` over the first 4 weeks).
- **SC-007**: Raman spends no time on the upkeep of auto-added companies: none of the outcomes above needs a manual
  step.

## Assumptions

- The HN "Who is Hiring" thread comes out once a month, at the start of the month (research lane: "monthly, 1st of
  month"). Its
  comments are available through the official HN API (Firebase) or the HN search API (Algolia), with no
  authentication. The plan picks one.
- Jobicy allows automated use of its free API if the radar names it as the source. Jobicy and WWR give each item a
  stable id or link.
- The board count for ranking (B5) uses the same board fetch as `probe`. For an ATS whose list has no descriptions
  (SmartRecruiters, BambooHR), the count uses the title and location only.
- 09:00 local time, the 20-minute limit and the 120-character cut are spec defaults. They are not grill decisions.
- The target list is a Markdown file with tables whose first column holds company names. This is true for the file
  now (2026-12-18).
- A source answers within the 15-second timeout of `http.ts`, as the ATS APIs do.
- The Mac has the network access that the ATS adapters need. Lanes and tests have none, so tests use saved responses
  (FR-013).
