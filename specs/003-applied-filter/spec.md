# Feature Specification: Hide postings already applied to (Notion)

**Feature Branch**: `spec/applied-filter`

**Created**: 2026-12-19

**Status**: Draft, for the spec gate

**Input**: User description: "в репорте я хочу видеть хотя бы 5 вакансий, но без тех, на которые я уже откликнулся
(внимательно: компания та же, но роль новая)". From the grill on 2026-12-19: hide postings already applied to,
read from the Notion data source "Job Applications 2026".

## Summary

The digest holds open, non-baseline postings of active companies with verdict `ok` that no digest showed before
(`src/query/digest.ts`). The radar has no data about applications. So a posting that Raman already applied to can
reach the digest. This happens when Raman found the posting somewhere else before the radar saw it (for example, the
first fetch of a company that discovery added), or when the radar finds a new posting for the same role at the same
company.

Raman keeps his applications in the Notion data source "Job Applications 2026". This feature reads that data source
once in each scheduled run and in each `radar fetch`, and matches its rows to postings. A posting whose application is
"In progress" never goes into a digest. A posting whose application has any other status, "No reply" included, goes
into the digest as usual, with the note "already applied <date>, <status>". A new role at a company that Raman
applied to is shown as usual. `radar new` marks the applied postings, so nothing disappears silently. When Notion is
not reachable, the run goes on without the filter.

The "at least 5 postings" part of the request is dropped (D1). The digest rule of feature 1 (FR-003 there: nothing
new, nothing sent) stays.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Postings whose application is in progress stay out of the digest (Priority: P1)

Raman's application to a posting is in progress, and its row in "Job Applications 2026" has the status
"In progress". The radar reads the row in the next run. From then on, that posting never goes into a digest while
the status is "In progress". A different role at the same company still goes into the digest.

**Why this priority**: This is the request. A digest line for a posting that Raman already applied to costs him time
and hides the postings that are new to him.

**Independent Test**: Run one scheduled run against the test database with a fake Notion answer (saved example rows)
and fake channels. Check which postings the digest holds, and that `alerted_at` stays empty for the hidden ones.

**Acceptance Scenarios**:

1. **Given** posting P at `https://jobs.ashbyhq.com/acme/1111-aaaa` is a digest candidate, and a Notion row has the
   Posting URL `https://jobs.ashbyhq.com/acme/1111-aaaa/application` with status "In progress", **When** the scheduled
   run makes the digest, **Then** P is not in the digest, **And** `alerted_at` of P stays empty (D6).
2. **Given** a Notion row with no Posting URL, Company "Acme Inc.", Role "Senior Frontend Engineer", status
   "In progress", and digest candidate P from company "Acme" with the title "Frontend Engineer II", **When** the run
   makes the digest, **Then** P is not in the digest (B7: case, the suffix "Inc." and the seniority words are ignored).
3. **Given** the same row as in scenario 2, and digest candidate Q from "Acme" with the title "Backend Engineer",
   **When** the run makes the digest, **Then** Q is in the digest as usual, with no note (B4).
4. **Given** a row with the Posting URL of posting P (status "In progress"), and digest candidate R from the same company
   with the same title but another ATS job id, **When** the run makes the digest, **Then** R is in the digest with no
   note. Only the URL rule applies to a row that has an ATS URL (D4, OP3).
5. **Given** the only digest candidates of a run are hidden by rows with status "In progress", **When** the run makes the
   digest, **Then** no digest goes out (feature 1, FR-003), **And** the run result is "nothing-new".
6. **Given** the Notion settings in `.env` are empty, **When** a scheduled run starts, **Then** the radar sends no
   request to Notion, the digest is the same as before this feature, **And** `radar schedule status` shows
   "Notion: off" (B1).
7. **Given** two rows match posting P, one with status "Rejected" (Applied 2026-12-10) and one with status
   "In progress" (Applied 2026-10-01), **When** the run makes the digest, **Then** P is not in the digest (D8: a row
   that hides wins, also when it is older).
8. **Given** a row with status "In progress", the Posting URL `https://www.linkedin.com/jobs/view/123`, Company "Acme"
   and Role "Frontend Engineer", and digest candidate P from "Acme" with the title "Senior Frontend Engineer",
   **When** the run makes the digest, **Then** P is not in the digest (D7: a URL with no ATS job id falls back to
   company and title).
9. **Given** the Notion token is set and the data source id is empty, **When** a scheduled run starts, **Then** the
   radar sends no request to Notion, the digest is the same as before this feature, **And** `radar schedule status`
   shows "Notion: off (missing <setting name>)" (B1).
10. **Given** posting P was hidden by a row with status "In progress" in two runs in a row, **When** Raman deletes the
    row and the next run makes the digest, **Then** P is in that digest once, with no note, **And** it is then marked
    as alerted (D6).
11. **Given** two companies on the same ATS, with postings P (company A) and S (company B) that have the same
    `ats_job_id`, and a row with the Posting URL of P and status "In progress", **When** the run makes the digest,
    **Then** P is not in the digest, **And** S is (FR-008: the board is part of the match).

---

### User Story 2 - Postings with any other application status show with a note (Priority: P1)

Raman applied, and the application has any status other than "In progress": "No reply", "Action needed",
"Waiting feedback", "Rejected", "Position closed", "Withdrawn" or "Delivery failed". The posting is still open.
It goes into the digest as usual, and its line says when Raman applied and the status.

**Why this priority**: Raman: rejected postings must not stay closed, but a note that he applied before helps.
"Action needed" and "Waiting feedback" usually mean a rejection in practice, and with no reply Raman applies again
(D5).

**Independent Test**: Run one scheduled run with fake Notion rows and fake channels. Check the Telegram text, the
macOS notification text and the HTML list file.

**Acceptance Scenarios**:

1. **Given** digest candidate P and a matching row with status "Rejected" and Applied 2026-11-14, **When** the run
   sends the digest, **Then** the Telegram line of P ends with the note "already applied 2026-11-14, Rejected", the
   HTML list shows the same note for P, **And** when P is the top posting, the macOS notification body has the note.
2. **Given** a matching row with status "No reply" and Applied 2026-12-01, **When** the run sends the digest, **Then**
   P is in the digest with the note "already applied 2026-12-01, No reply" (D5). The same holds for "Action
   needed", "Waiting feedback", "Position closed" and "Delivery failed".
3. **Given** a matching row with status "Withdrawn" and no Applied date, **When** the run sends the digest, **Then** the
   note is "already applied, Withdrawn".
4. **Given** posting P was hidden in earlier runs by a row with status "In progress", and Raman changes the status to
   "Rejected", **When** the next run makes the digest, **Then** P is in that digest once, with the note, **And** it is
   then marked as alerted like any other digest posting (D6).
5. **Given** two matching rows with statuses "Rejected" (Applied 2026-09-01) and "Withdrawn" (Applied 2026-11-20),
   **When** the run sends the digest, **Then** the note is "already applied 2026-11-20, Withdrawn" (D8).
6. **Given** two matching rows, "Rejected" with Applied 2026-09-01 and "Withdrawn" with no Applied date, **When** the
   run sends the digest, **Then** the note is "already applied 2026-09-01, Rejected" (D8: a row with no date comes
   last).
7. **Given** a matching row with an empty Status and Applied 2026-12-15, **When** the run sends the digest, **Then** P
   is in the digest with the note "already applied 2026-12-15" (D9).
8. **Given** a matching row with the Status option "Ghosted" (not in the list of D5) and Applied 2026-12-01, **When**
   the run sends the digest, **Then** P is in the digest with the note "already applied 2026-12-01, Ghosted" (D9).
9. **Given** a digest with 60 postings and notes on many of them, **When** the run builds the Telegram text, **Then** the
   text stays inside 4,096 characters, with the "and K more" line of feature 1 (FR-015 there).

---

### User Story 3 - `radar new` marks the applied postings (Priority: P2)

`radar new` still lists every posting it listed before. A posting that the filter hides has the mark `[applied]`.
A posting with another matching status has a mark with the status and the date.

**Why this priority**: Nothing disappears silently. Raman can see why a posting is missing from the digest.

**Independent Test**: Run `radar new` against the test database with a stored copy of example rows. Check the output.

**Acceptance Scenarios**:

1. **Given** posting P matches a row with status "In progress", **When** Raman runs `radar new`, **Then** P is in the list
   with the mark `[applied]`.
2. **Given** posting Q matches a row with status "Rejected" and Applied 2026-11-14, **When** Raman runs `radar new`,
   **Then** Q has the mark `[applied: rejected 2026-11-14]`.
3. **Given** `radar new` runs, **When** it prints its output, **Then** the count line stays as it is now, **And** one
   more line after it says the time of the applied list it used ("applied list from 2026-12-19 10:02"), "applied
   filter off" when a Notion setting is empty (no marks then, also when a stored copy exists, B1), or "applied list:
   none yet" when the settings are set and no read has succeeded.
4. **Given** the Notion read of the last run failed, **When** Raman runs `radar new`, **Then** it uses the copy of the
   last successful read and shows its time (D10), **And** it sends no request to Notion.

---

### User Story 4 - A Notion problem never stops the alerts (Priority: P2)

When Notion is down, the token is wrong, or the data source is not shared with the integration, the run works as it
did before this feature. The digest says that the filter was off. `radar schedule status` shows the failure.

**Why this priority**: Feature 1 made the alerts the core value (feature 1, D7). The filter must not put them at risk.
A digest with an applied posting in it is a small cost. A missed digest is a large one.

**Independent Test**: Run scheduled runs with a fake Notion that answers HTTP 401, HTTP 500, a broken body, a time-out,
and a good first page with a failed second page. Check the run result, the alerts the fake channels get, the run
state and the footer.

**Acceptance Scenarios**:

1. **Given** Notion answers HTTP 401, **When** a scheduled run makes the digest, **Then** the run result is the same as
   without the filter, no failure alert goes out, every candidate is in the digest without a note, **And** the digest
   footer has the line "Notion failed: applied postings not hidden" (D11).
2. **Given** the read failed at 10:01, **When** Raman runs `radar schedule status`, **Then** it shows
   "Notion: failed at 2026-12-19 10:01, last ok 2026-12-19 09:01". The line holds no error text.
3. **Given** the first page of rows comes back and the second page fails, **When** the run makes the digest, **Then** the
   read counts as failed, the digest has no filter, **And** the stored copy from the last successful read stays as it
   was (D12).
4. **Given** the token is `secret_abc` and Notion answers with an error text that contains it, **When** the run writes
   its state and logs, **Then** neither `state.json`, the console output, nor the digest holds `secret_abc` (FR-006).
5. **Given** a read that fails, and no new candidate, **When** the run ends, **Then** no digest goes out. The footer line
   alone never triggers a digest (feature 1, FR-003).
6. **Given** Raman runs `radar fetch` by hand, **When** it ends, **Then** it read Notion once, stored the copy on
   success, and updated the Notion line of `radar schedule status`, **And** it sent no alert, **And** its console
   output is the same as before this feature (feature 1 B4, feature 2 FR-012).
7. **Given** any run with the filter on, **When** the fake Notion records each request, **Then** every request goes to
   `https://api.notion.com`, carries the token only in its header, uses only the read calls that FR-007 lists, and
   creates, changes or deletes nothing (B8).
8. **Given** a fake Notion that does not answer, **When** a scheduled run makes the digest, **Then** the read stops
   after 60 seconds by the fake clock and counts as failed, **And** the run goes on as in scenario 1 (D12).
9. **Given** a Notion answer whose rows have no "Posting URL" property (Raman renamed it), **When** the run reads
   Notion, **Then** the read counts as failed, **And** the stored copy stays as it was (D12).
10. **Given** the lock is held by a live run, **When** a scheduled run starts, **Then** it exits as in feature 1 (B8
    there) **And** sends no request to Notion (FR-003).

---

### Edge Cases

- **A row has a Posting URL that gives no ATS job id** (a LinkedIn link, a company careers page, a typo): the row is
  matched by company and title, as a row without a URL (D7).
- **The same role is posted again with a new ATS job id** (a repost), and the row has the old URL: the new posting is
  shown with no note (D4). OP3 asks Raman if this is right.
- **Two postings of one company have the same normalized title** (for example two locations), and a row without a URL
  matches the title: both postings get the same result (hidden or note).
- **A row's Role differs in more than seniority words** ("Frontend Engineer (React)" and "Frontend Engineer"): no
  match. B7 compares normalized titles for equality, not for similarity. The posting is shown with no note.
- **The posting's company name in the radar is not the name in the row** ("Acme" and "Acme Labs"): no match by title.
  A Posting URL in the row avoids this.
- **A row has an empty Status**: the posting is shown, with the note "already applied <date>" (D9).
- **A row has a Status option that is not in the list of D5** (Raman adds an option later): the posting is shown with
  the note, and the note shows the option name after the cleanup of feature 1 D10 (D9).
- **A row has an empty Company and Role and no URL**: it matches nothing.
- **The data source has more rows than one page of the Notion answer**: the radar reads every page. A failure on any
  page fails the whole read (D12).
- **A hidden posting closes**: it is not open, so it leaves the candidates as usual. If it comes back, `alerted_at` is
  still empty, and the filter applies again.
- **A posting was already in a digest before Raman applied**: `alerted_at` is set, so it never goes into a digest again
  (feature 1). The filter does not change this. `radar new` still marks it.
- **Baseline postings**: they never go into a digest (feature 1). `radar new` leaves them out as before, so they get no
  mark.
- **A posting with verdict `unclear`**: it never goes into a digest. `radar new` shows it with a mark when it matches.
- **Raman deletes a row in Notion**: the next successful read replaces the copy, and the posting is no longer matched.
  If it was hidden and still open, it goes into the next digest.
- **The read takes very long**: it stops after 60 seconds and counts as failed (D12). The run goes on.
- **The Notion settings are half set** (a token and no data source id, or the reverse): the filter is off, as with
  empty settings, and `radar schedule status` shows "Notion: off (missing <setting name>)".

## Decisions

Raman approved D1 to D5 in the grill on 2026-12-19. Raman changed D5 twice on 2026-12-19, after the grill (via the
orchestrator). The text below is the final one. The bold text of D1 to D5 follows the grill record. D6 to D12 are
**NEW**: the spec lane added them on 2026-12-19 to close gaps that the grill left open. Raman must approve them at the spec gate (OP4).

**D1. No minimum count and no filler.** When nothing new fits, nothing is sent. Feature 1 FR-003 stays. The "at least
5" request is dropped.
_When_: 2026-12-19. _Why_: Raman: "если нет так нет".

**D2. Before any rule change, a read-only lane (T32) audits false drops by the location and role rules.** This
feature changes no rule.
_When_: 2026-12-19. _Why_: Raman thinks that more postings fit than the radar shows. Fixes from T32 are separate
small changes.

**D3. "Already applied" comes from the Notion data source "Job Applications 2026"
(`collection://1fd30ab4-deca-445e-a6b8-2899902b9d3f`).** The radar reads it through the Notion API with an internal
integration token in `.env`. Raman shares the database with the integration.
_When_: 2026-12-19. _Why_: Notion is Raman's master tracker. The local cv_improver records are prose and cannot be
parsed (reader lane T30: 34 `posting.md` files, 9 with a URL).

**D4. Match rule: a posting is "applied" when a Notion row has the same Posting URL (the same ATS job id). When the
row has no URL, the posting is "applied" when the company is the same and the role title is nearly the same.** The
same company with a different role is shown.
_When_: 2026-12-19. _Why_: Raman: "давай так". The Posting URL property says "joins with job-radar by URL".

**D5 (changed 2026-12-19, final). Only an applied row with status "In progress" hides the posting.** Every other
status, "No reply" included ("Action needed", "Waiting feedback", "Rejected", "Position closed", "Withdrawn",
"Delivery failed"), does not hide it: the posting is shown as usual, with the note "already applied <date>, <status>"
in the digest line. No time window.
_When_: 2026-12-19. _Why_: Raman: rejected postings must not stay closed, a note that he applied is enough.
"Action needed" and "Waiting feedback" usually mean a rejection in practice. With no reply, Raman applies again.

**D6 (NEW). A hidden posting keeps `alerted_at` empty.** When no matching row hides it any more (its status changed,
or the row is gone), the posting goes into the next digest once, if it is still a candidate, with the note when a
row still matches.
_When_: 2026-12-19 (spec lane). _Why_: D5 says that an answered application does not hide the posting. Raman never saw
the posting in a digest. If the radar set `alerted_at` while it hid the posting, D5 could never show it. Raman must
check this reading: the posting then comes as a "new" line in a digest, often weeks after it was first seen. It then
also counts in `radar lag` with a long "first seen → alerted" time (feature 1, D8 and FR-009 there). OP7 asks about
this.

**D7 (NEW). A row whose Posting URL gives no ATS job id is matched as a row without a URL.** This covers links to
LinkedIn, company careers pages, and URLs that the radar cannot read.
_When_: 2026-12-19 (spec lane). _Why_: D4 names the URL rule for "the same ATS job id". A row with another kind of URL
would otherwise match nothing, although it names a company and a role.

**D8 (NEW). When several rows match one posting, a row that hides wins. Else the note uses the row with the latest
Applied date. A row with no Applied date comes last.**
_When_: 2026-12-19 (spec lane). _Why_: an application in progress is the current state, also when an older one
ended. The latest ended application is the most useful note.

**D9 (NEW). A row with an empty Status or an unknown Status option shows the posting with the note. With an empty
Status, the note has no status part: "already applied <date>".**
_When_: 2026-12-19 (spec lane). _Why_: D5 names exactly one hiding status. A new row with no status yet means
"applied, no answer yet", which is "No reply", and "No reply" does not hide. An option that Raman adds later does not
hide either.

**D10 (NEW). The radar keeps the rows of the last successful read in the database, and replaces them as a whole on
each successful read. `radar new` uses this copy and sends no request to Notion. The digest uses only the read of its
own run.** In a scheduled run, the read happens after the fetch and scoring steps and before the digest step.
_When_: 2026-12-19 (spec lane). _Why_: B2 reads Notion in fetch runs only, and B5 needs the rows in `radar new`, which
makes no network request now. B6 says that a run with a failed read has no filter, so the digest does not use an old
copy (OP2 asks if it should).

**D11 (NEW). A digest that a run sends after a failed Notion read has the footer line "Notion failed: applied postings
not hidden".** A footer line alone never triggers a digest. The line is fixed text (feature 2, FR-005) and counts
inside the 4,096-character Telegram limit with the other footer lines (feature 1, FR-015).
_When_: 2026-12-19 (spec lane). _Why_: B6 keeps the run going without the filter. Then the digest can hold applied
postings, and the line tells Raman why. The "3 days in a row" rule of discovery fits a source that runs once a day. The
filter acts on each digest, so each digest says whether it was on. This differs from the grill text of B6 ("same
failure rules as discovery sources"): OP6 asks Raman.

**D12 (NEW). A read is all or nothing. It reads every row, and stops after 60 seconds. A failure on any page, or a
missing property, fails the whole read.** A failed read keeps the stored copy as it was.
_When_: 2026-12-19 (spec lane). _Why_: a partial list hides some applied postings and not others, with no sign of it.
The 60-second limit keeps the run far from the stuck-lock limit of feature 1 (D16 there).

## Requirements _(mandatory)_

### Behaviors (B1–B8, confirmed by Raman on 2026-12-19; B3 changed with D5, final on 2026-12-19)

- **B1 (switch)**: The Notion token and the data source id in `.env` MUST turn the applied filter on. When either one is
  empty, the filter MUST be off, the radar MUST send no request to Notion, and the radar MUST work as it does now.
- **B2 (read)**: Each scheduled run and each `radar fetch` MUST read the rows of "Job Applications 2026" once. The
  radar reads only Company, Role, Posting URL, Status and Applied.
- **B3 (digest)**: A posting that matches a row with status "In progress" MUST NOT be in a digest. A posting that
  matches only rows with other statuses ("No reply" included, and an empty status, D9) MUST be in the digest as
  usual, with the note "already applied <date>, <status>" in its digest line: Telegram, the macOS notification and
  the HTML list.
- **B4 (new role)**: A posting at a company that Raman applied to MUST be shown as usual when no row matches it by D4.
- **B5 (`radar new`)**: `radar new` MUST still list the applied postings, with the mark `[applied]` (hidden by B3) or
  `[applied: <status> <date>]` (for example `[applied: rejected 2026-11-14]`), so nothing disappears silently.
- **B6 (failure)**: When Notion is not reachable or the token is wrong, the run MUST go on without the filter. It MUST
  NOT fail and MUST NOT send a failure alert. `radar schedule status` MUST show "Notion: failed" with the time. Each
  source fails on its own, as discovery sources do (feature 2, FR-002).
- **B7 (normalize)**: The title match MUST ignore case, punctuation and the seniority words Senior, Staff, Lead, II
  and III. The company match MUST ignore case and the suffixes Inc, Ltd, GmbH and S.A.
- **B8 (read only)**: The radar MUST NOT write anything to Notion.

### Functional Requirements

- **FR-001 (settings)**: The token and the data source id MUST come from `.env` (the plan names the two settings).
  `.env.example` MUST ship both with an empty value and a comment (constitution VI). The settings MUST be an input to
  the read, so tests can replace them, as `readSettings` in `src/collect/discover-settings.ts` does for discovery.
- **FR-002 (fields)**: From each row, the radar MUST keep only Company, Role, Posting URL, Status and Applied. When the
  Notion answer holds other properties (Application, Notes, Evidence, Source, any other), the radar MUST drop them at
  once and MUST NOT store, log or show them. Company and Role MUST be cut to 120 characters.
- **FR-003 (when)**: A scheduled run MUST read Notion once, after the fetch, scoring and auto-drop steps and before
  it lists the digest candidates (D10). A run that exits on a held lock (feature 1, B8), or whose whole-run failure
  stops it before that point, MUST NOT read Notion. `radar fetch` MUST read Notion once, after its fetch, inside the
  run lock (feature 1, D13). It sends no alert and keeps its console output (feature 1 B4, feature 2 FR-012). The
  discovery step after the digest (feature 2, D10) does not change, and a Notion failure does not affect it.
- **FR-004 (failure)**: The read fails on a request error, an HTTP error answer, an answer that cannot be read, a
  missing property, or the 60-second limit (D12). A failed read MUST keep the stored copy, MUST NOT change the run
  result, MUST NOT send a failure alert, and MUST leave the digest of that run without the filter and without notes,
  with the footer line of D11.
- **FR-005 (status)**: The run state MUST hold the time and result of the last read, the time of the last successful
  read, and its row count. `radar schedule status` MUST show one Notion line with fixed text and no error text:
  "Notion: off", "Notion: off (missing <setting name>)", "Notion: ok, <N> rows, <YYYY-MM-DD HH:MM>", or
  "Notion: failed at <YYYY-MM-DD HH:MM>, last ok <YYYY-MM-DD HH:MM | never>".
- **FR-006 (token)**: The token MUST go only to `api.notion.com` over https, in a request header. It MUST NOT appear in
  a URL, a log line, an error message, `state.json`, the launchd agent file (feature 1, D15), the status output, the
  stored copy or a digest. Any error text that the radar
  keeps MUST pass a scrub of the token first, as `scrubToken` in `src/alert/text.ts` does for the Telegram token.
- **FR-007 (requests)**: A request to Notion MUST carry only the token, the data source id, the page cursor and fixed
  query options. It MUST NOT carry posting, profile, CV or evidence text (constitution IV). The radar MUST use only
  Notion calls that read (B8): retrieve the data source, and query the data source. The query call is an HTTP
  `POST` that reads, so the plan lists the allowed method and path pairs, and the test of story 4 scenario 7 checks
  each request against that list (not "GET only").
- **FR-008 (URL match)**: A Posting URL gives an ATS, a board and a job id only when it is an `https` URL whose whole
  host is a known host of a supported ATS, with the board and the job id in the places that ATS uses (the plan lists
  one pattern per ATS, as feature 2 FR-009 does for boards). Query strings, fragments, a trailing slash and an
  `/application` or `/apply` suffix MUST NOT stop a match. The posting matches when the ATS and the board of its
  company and its `ats_job_id` are the same. The board is part of the match, because some ATS number jobs per
  company, and `postings` is unique on `(company_id, ats_job_id)` only. Otherwise D7 applies.
- **FR-009 (title and company match)**: For a row without a usable URL (D4, D7), the posting matches when the
  normalized company names are equal and the normalized titles are equal (B7). Normalize a title: lower case,
  punctuation to spaces, remove the words "senior", "staff", "lead", "ii" and "iii", collapse spaces. Normalize a
  company: lower case; remove outer spaces and one final dot; remove a final "inc", "ltd", "gmbh" or "s.a" with the
  comma and spaces before it. So "Acme Inc.", "Acme, Inc", "ACME GmbH" and "Acme S.A." all become "acme". A row with an empty Company or an empty Role matches nothing by this rule.
- **FR-010 (note)**: The note MUST be "already applied <YYYY-MM-DD>, <status>". Without an Applied date it is
  "already applied, <status>". With an empty Status it is "already applied <YYYY-MM-DD>" (D9), and "already applied"
  with neither (D8 picks the row). The status shows as its Notion option name after the cleanup of feature 1 D10.
  The note MUST count inside the 4,096-character Telegram limit (feature 1, FR-015). The note holds no Company or Role
  text from Notion. The note in the Telegram line needs the amendment of OP5.
- **FR-011 (hidden postings)**: A hidden posting MUST NOT count as a candidate: a run whose only candidates are hidden
  sends no digest. The radar MUST NOT set `alerted_at` of a hidden posting (D6).
- **FR-012 (`radar new` output)**: `radar new` MUST keep its name, inputs and current lines (constitution, "What Must
  Not Change" item 8), add the mark of B5 to each matched posting (the status in lower case; `[applied: <date>]` with an
  empty Status; no date part without an Applied date), and add one line after the count line (story 3, scenario 3).
  When a Notion setting is empty, it shows no marks (B1). It MUST NOT send a request to Notion (D10).
- **FR-013 (untrusted text)**: Row text (Company, Role, Posting URL, Status) is data. The radar uses Company, Role and
  Posting URL only to compare. It MUST NOT open a Posting URL. It shows only the Status, after cleanup (FR-010).
- **FR-014 (storage)**: The copy of the rows MUST live in the database (D10), in a new migration `0012_…` with a
  `-- Down Migration` section (constitution X). A successful read MUST replace the copy in one transaction.
- **FR-015 (tests)**: Tests MUST use a fake fetch function with saved Notion answers in `test/fixtures/`, a fixed
  "now", and the test database. No test reaches the network. The saved answers MUST hold example data only: no real
  companies from Raman's tracker and no real ids (constitution VI).

### Key Entities

- **Applied row** (new, a copy in the database): one row of "Job Applications 2026" from the last successful read:
  Company, Role, Posting URL, Status, Applied date, and the time of the read. Replaced as a whole on each successful
  read.
- **Applied match** (computed, not stored): for one posting, the result of D4, D7 and D8: "hidden", "note" (with the
  status and the date of the chosen row), or "none".
- **Posting** (`postings`): unchanged columns. The URL rule compares the ATS and `ats_job_id`. A hidden posting keeps
  `alerted_at` empty (D6).
- **Run state** (`state.json`): gets the Notion read result: the time and result of the last read, the time of the
  last successful read, and its row count.

### Components and data

```mermaid
flowchart LR
  env[(".env<br/>Notion token + data source id")]
  notion["Notion API<br/>api.notion.com<br/>Job Applications 2026<br/>read only"]
  launchd["launchd agent<br/>every hour"]
  run["scheduled run<br/>(feature 1)"]
  manual["radar fetch<br/>(manual)"]
  fetchstep["fetch + scoring<br/>(unchanged)"]
  read["Notion read<br/>5 properties, all pages,<br/>60 s, all or nothing"]
  match["applied match<br/>URL: same ATS job id<br/>else company + title (B7)<br/>hide: In progress only<br/>other statuses: note"]
  candidates["digest candidates<br/>open, non-baseline, ok,<br/>never alerted"]
  digest["digest<br/>Telegram, macOS, HTML<br/>note: already applied date, status"]
  footer["footer line<br/>Notion failed:<br/>applied postings not hidden"]
  newcmd["radar new<br/>[applied] / [applied: status date]"]
  status["radar schedule status<br/>Notion: off / ok / failed"]

  copy[("applied rows<br/>copy of last ok read")]
  postings[("postings<br/>ats_job_id, alerted_at")]
  state[("run state<br/>Notion result")]

  launchd --> run
  run --> fetchstep
  manual --> fetchstep
  fetchstep --> read
  env --> read
  read -->|read-only calls, token in header| notion
  read -->|ok: replace| copy
  read -->|result, time| state
  postings --> candidates
  candidates --> match
  read -->|scheduled run only: this run's rows, or none if failed| match
  match -->|not hidden| digest
  state --> footer
  footer --> digest
  digest -->|mark alerted, shown only| postings
  copy --> newcmd
  postings --> newcmd
  env -->|off when a setting is empty| newcmd
  state --> status
  env -->|off / missing setting| status
```

## Constitution Check

- **I (test or eval)**: each behavior B1–B8 and each NEW decision gets a vitest test with a fake Notion fetch
  function, saved answers and a fixed clock (FR-015).
- **II (fresh labels)**: does not apply. No embedding, score, ranking or rule changes. The filter acts after the
  verdict.
- **III (untrusted text)**: row text is data (FR-013). The constitution names posting text and discovery source text,
  not Notion rows. OP1 asks to add them.
- **IV (no secrets or personal data to an API)**: **needs two amendments.** (1) OP1: IV allows one credential (the
  Telegram bot token) and lists the outbound hosts. This feature adds a second credential, the Notion token, that
  goes only to `api.notion.com`, and a new outbound host. The requests carry no personal data (FR-007). The answers
  carry Raman's own application data, which stays in the local database (FR-002, FR-014). (2) OP5: IV says that a
  message holds public posting data only. The note "already applied <date>, <status>" is Raman's own application
  data, and B3 sends it to Telegram. The macOS notification and the HTML list stay on the Mac, so they need no
  amendment.
- **Project `CLAUDE.md`**: principles I to V come from it, and it wins (constitution, Governance). Its "Verifying"
  section names the Telegram token as the only exception and says that alerts hold public posting data only. The
  amendments of OP1 and OP5 must change that text too.
- **V (one idea per change)**: the plan must split the work. A possible order:
  1. The match rules (URL, company and title) as pure functions, with tests.
  2. The migration and the Notion read with its settings, status line and failure rules.
  3. The filter and notes in the digest, with the D11 footer.
  4. The marks in `radar new`.
- **VI (example data only)**: `.env.example` ships empty values (FR-001). Saved answers hold example data (FR-015).
- **VII–IX (layers, transactions, SQL)**: the plan picks the folder of the Notion read (`src/collect` reads outside
  data now). The SQL that only reads the copy goes in `src/query`. The caller owns the transaction (FR-014).
- **X (migrations)**: a new migration `0012` with a down section (FR-014).
- **XII (ATS adapters)**: does not apply. Notion is not an ATS. The plan decides if the read uses `getJson` in
  `http.ts`, with an injected fetch function (FR-015).
- **XIII (test database only)**: unchanged.
- **What Must Not Change**:
  - Item 2 (baseline): holds. `radar new` still leaves baseline postings out, and the filter changes no baseline.
  - Item 3 (only open postings of active companies): holds. The filter only removes candidates.
  - Item 8 (public interfaces): holds. `radar new` keeps its name and inputs. Its output gets marks and one more line
    (FR-012). The HTTP API and the MCP tools do not change.

## Changes to Features 1 and 2

This feature changes these rules of the earlier specs. Each change is named here so that the review can check it.

- **Feature 1, B3 (digest content)**: a candidate that a row with status "In progress" matches leaves the digest
  (B3, FR-011). The other parts of B3 stay: a hidden posting keeps `alerted_at` empty (D6).
- **Feature 1, FR-007 (Telegram content)**: a Telegram line gets the note of FR-010, and the footer gets the fixed
  line of D11. The note needs OP5.
- **Feature 1, B1 (`radar schedule status`)**: one more line, the Notion line of FR-005.
- **Feature 1, D8 and FR-009 (`radar lag`)**: unchanged rules, but a posting that D6 shows late has a long "first
  seen → alerted" time (OP7).
- **Unchanged**: feature 1 FR-003 (nothing new, nothing sent; a footer alone sends nothing), D7 and D11 (failure
  alerts: a Notion failure is not a whole-run failure), D12 (`alerted_at` meaning), D13 and D16 (run lock, 2-hour
  stuck limit: the read stops after 60 seconds, D12), and feature 1 B4 and feature 2 FR-012 (`radar fetch` output).
  Feature 2: discovery at 09:00 after the digest (D7, D10 there), its footer lines (FR-004, FR-005 there) and its
  50-minute stop.

## Out of Scope

- A minimum number of postings per digest, and any filler (D1).
- Writes to Notion: status updates, or rows that job-radar adds (B8).
- A time window for a new application to the same posting. An application with any status other than "In progress"
  shows the posting at once, and an "In progress" application hides it for as long as it has that status.
- Rule fixes from audit T32 (the Stripe "N/A" location, the Sanity "Marketing Systems" title). A separate small change
  if Raman wants it.
- Showing the 58 baseline `ok` postings that no digest showed.
- The applied marks in the HTTP API and the MCP tools (`new_matches`, `search_postings`).
- Fuzzy title match (edit distance, embeddings). B7 compares normalized titles for equality.

## Open Points

- **OP1 (constitution IV and III)**: IV must allow a second credential, the Notion token, sent only to
  `api.notion.com`, and list `api.notion.com` as an outbound host. III should say that Notion row text is untrusted
  data. Only Raman approves an amendment (MINOR, version 2.1.0). This spec does not edit the constitution or
  `CLAUDE.md`. Proposed text:
  - IV, credential sentence: "A credential from `.env` MUST go only to the service that issued it (the Telegram bot
    token goes to `api.telegram.org`, the Notion integration token goes to `api.notion.com`)."
  - IV, "Now the radar sends" paragraph, add: "It also reads the owner's Notion data source "Job Applications 2026"
    at `api.notion.com` with read-only calls. These requests carry only the token, the data source id, a page cursor
    and fixed query options." Replace "It holds one credential: the Telegram bot token." with "It holds two
    credentials: the Telegram bot token and the Notion integration token."
  - III, add: "Rows of the owner's Notion application tracker (Company, Role, Posting URL, Status) are untrusted input
    in the same way. Code uses them only to compare and to show the status, and never opens a Posting URL."
  - `CLAUDE.md` "Verifying": "Exception: the Telegram bot token goes only to api.telegram.org, the Notion token goes
    only to api.notion.com, …" and "Discovery source text (…) and Notion tracker rows are untrusted too."
    Recommendation: approve. Without it, the feature cannot read Notion.
- **OP2 (failed read: no filter, or the last copy?)**: B6 says that a run with a failed read has no filter. The radar
  keeps a copy of the last successful read anyway (D10). With the copy, an outage of a few hours would not let applied
  postings into the digest, and D6 would not show them later as "new". Options: (a) as the grill says: no filter, and
  the D11 footer; (b) use the copy when it is less than 24 hours old, else no filter. The spec follows (a).
- **OP3 (repost with a new job id)**: D4 uses only the URL rule for a row with an ATS URL. A repost of the same role
  with a new job id is then shown with no note. Options: (a) as D4 says; (b) when the URL does not match, also try the
  company and title rule. The spec follows (a).
- **OP4 (NEW decisions)**: D6 to D12 need Raman's approval at the spec gate. D6 and D9 change what Raman sees most.
- **OP5 (constitution IV and feature 1 FR-007: the note in Telegram)**: IV and `CLAUDE.md` say that a message holds
  public posting data only, and feature 1 FR-007 lists the only fields of a Telegram message. The note "already
  applied <date>, <status>" is Raman's own application data, and B3 (grill) puts it in the Telegram line. Options:
  (a) amend. IV, after "A message MUST hold public posting data only: no profile, CV or evidence text.", add: "One
  exception: a digest line MAY hold the note "already applied <date>, <status>": the date and the status option of
  the owner's own application, with no other tracker text." `CLAUDE.md` "Verifying": "alerts hold public posting data
  only, plus that note." Feature 1 FR-007 gets the note and the D11 line in its list. (b) No note in Telegram, the note
  only in the macOS notification and the HTML list, which stay on the Mac. Recommendation: (a), because Raman named
  Telegram in B3, and the note holds no CV, profile or evidence text and no data of another person.
- **OP6 (D11 and the grill text of B6)**: the grill says "same failure rules as discovery sources". Discovery puts a
  footer line in the digest only after 3 days of failures (feature 2, FR-004). D11 puts the line in every digest
  after a failed read. Options: (a) D11 as written; (b) the discovery rule: the line only after 3 days of failed
  reads. Recommendation: (a). The filter acts on each digest, so a digest without it must say so. With (b), up to 3
  days of digests can hold applied postings with no sign.
- **OP7 (D6 and `radar lag`)**: a posting that D6 hides for weeks and then shows counts in `radar lag` with a long
  "first seen → alerted" time, which skews the median and the worst value. Options: (a) accept it, because such
  postings are few; (b) leave postings that were ever hidden out of `radar lag`, which needs one more column.
  Recommendation: (a).

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: In runs with a successful read, no digest holds a posting that matches a row with status "In progress"
  (checked in tests, and in the first 4 weeks by a comparison of the digests with the tracker).
- **SC-002**: Every digest posting that matches a row with another status carries the note (checked in tests).
- **SC-003**: No scheduled run fails, and no failure alert goes out, because of Notion (checked in tests, and in the run
  state over the first 4 weeks).
- **SC-004**: A posting at a company that Raman applied to, with a role that no row matches, reaches the digest as
  before (checked in tests).
- **SC-005**: The Notion token appears in no file that the radar writes and in no output (checked in tests with a known
  fake token).
- **SC-006**: The read adds at most 60 seconds to a run, also when Notion does not answer.

## Assumptions

- Raman keeps the data source "Job Applications 2026" with the properties and status options listed in D5, and the
  Posting URL property holds the URL of the posting on its ATS when he has it.
- An internal Notion integration can read the data source after Raman shares the database with it. The plan picks the
  API calls and the API version.
- The data source holds at most a few hundred rows, so one read takes a few requests.
- "Nearly the same role title" in D4 means equal after the normalization of B7. The grill did not ask for a
  similarity score.
- The 60-second limit, the 120-character cut and the note format are spec defaults, not grill decisions.
- The digest of feature 1 and the discovery of feature 2 do not change, except for the filter, the notes and the D11
  footer line.
