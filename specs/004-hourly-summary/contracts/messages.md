# Contract: Telegram messages, setting and status line

All times are local. `<start>` is `HH:MM` on the same local day as the run, else `YYYY-MM-DD HH:MM`. These texts hold
only fixed words, numbers, local times and the fixed source names (FR-004).

_2026-12-21, spec 005 (D21): the summary lines get "not checked by experience: <N>" after "fit, hidden as applied" and
before the Notion line, also when N is 0. The line "new postings" gets the part "experience <E>" after "role" when E is above
zero._

_2026-12-23, spec 005 (D4, D21): once the first check ran, a digest holds only "fits" postings; with only waiting ones
the message is the summary-only one. The line becomes "not checked by experience: <N> (<M> with a fitting title)"; the
part in brackets is left out when M is 0._

_2026-12-28, [spec 006](../../006-auto-check/spec.md) D9: when the switch is on, two more lines after "not checked by experience":
"automatic check: <state>" and "waiting for your answer: <U>"._

## Summary-only message (no digest candidate)

```text
job-radar <HH:MM>: nothing new since <start>
companies: <N> ok, <M> failed
new postings: <T> (location <L>, role <R>, unclear <U>, fit <F>)
fit, hidden as applied: <H>
Notion: ok | failed | off
discovery today: not run yet | <A> added | <A> added, failed: <sources> | failed
```

- The `fit, hidden as applied` line shows only when Notion is `ok` and H > 0.
- `<sources>`: "target list", "HN", "Jobicy", "WWR" in that order, joined with ", ".
- No footer lines of features 1 to 3 (D8).

## Digest message (candidates)

```text
job-radar: <K> new
<posting lines>
and <K2> more                      (only when the limit cut lines)
<footer lines of features 1 to 3>  (as today)
summary since <start>
companies: ...
new postings: ...
...                                (the same summary lines, same rules)
```

The macOS notification and the HTML list file do not change. When the 4,096-character limit applies, posting lines go
first. The footer and the summary stay.

## Failure text (D10)

The fixed text of feature 1 D11 for the failure kind, to Telegram only, when the 6-hour alert is not due and the summary
is on. Same texts as `failureText(kind, at)`.

## Setting

`HOURLY_SUMMARY` in `.env`: "0", "false" or "off" (any case) turns the summary off. Empty, unset or any other value
keeps it on. Off means features 1 to 3 exactly, with no failure text either.

## `radar schedule status`

One more line, after the Notion line:

- `Hourly summary: off`
- `Hourly summary: on, last report <YYYY-MM-DD HH:MM>`
- `Hourly summary: on, no report yet`
