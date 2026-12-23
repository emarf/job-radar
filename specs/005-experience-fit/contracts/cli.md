# Contract: commands, texts and the Claude Code call

## Commands

All three run from the project folder, with `--profile <path>` (default `profile.yaml`). The rubric is `rubric.md`.

| Command             | Does                               |
| ------------------- | ---------------------------------- |
| `radar check`       | check, then ask the open questions |
| `radar check label` | label fresh postings, blind (D14)  |
| `radar check eval`  | compare the check with the labels  |

Exit code 0: done, or the user said no. Exit code 1: no terminal, another session runs, rubric or facts missing, no
passed eval (`radar check`), too few labels (`eval`), or a stop after two failed calls.

## Stop texts (no call is made)

- `radar check needs a terminal`
- `a check is running`
- `rubric.md: missing or incomplete. Copy examples/rubric.example.md to rubric.md and edit it.`
- Missing profile or fact file: the message names the file.
- `no passed eval for the current instructions and model. Run radar check eval.` followed by the numbers of the last
  eval, when there is one.
- `nothing to check` (no new posting, no re-check, no open question).

A warning, not a stop: `the rubric or the facts changed since the last eval`.

## `radar check`

```text
12 new, 8 to check again. Check? [y / new / n]
8 checked: 3 fit, 4 do not fit, 1 unsure, 1 failed
stopped: 7 of 20 checked. Run `claude` once by hand to see the error.
```

`new` is offered only when both numbers are above 0. With one number, the prompt holds only that part. Any other reply
asks again. The second line has `, <X> failed` only when X > 0. An open question shows title, company, link and
reason, then `Fit? [y / n / s]`. A closed input counts as skip and ends the questions.

2026-12-23, Raman: a posting with an `unclear` location also has a question when the check said `fits`. Before the
reason, the question shows `location: <location text> (<location reason>)`. One answer decides the fit and the
location.

## `radar check label`

Each posting: title, company, location, link, then `Fit? [y / n / s]`. No verdict, score or rule reason. At the end:
`<n> labels (<f> fit, <m> no)`, and what is still needed.

## `radar check eval`

Too few labels: `need <k> more labels`, or `need <k> more fit labels` (or `no labels`). Else
`<n> calls (<a> labels, <b> answers to unsure). Run? [y / n]`, then:

```text
labels: 30 (11 fit, 19 no), 2026-12-23 to 2026-12-28
agreed: 25 of 30, needed 24
fits rejected: 1 of 11, allowed 2
unsure: 3
the title rule agrees: 17 of 30
result: pass
answers to unsure: agreed 4 of 7
differ:
  #123 <company> — <title>: you fit, check does not fit (<reason>)
```

## Digest, `radar new`, `radar show`

- Telegram: under the posting line, `fits: <reason>`. A reason with `://`, `www.`, `@` or a private marker gives
  `fits: reason not shown, see radar show`. The two lines are cut together. The HTML list shows the same line in the
  Note column. The macOS notification does not change.
- `radar new`: a posting with verdict `fits` or `unsure` adds `(fits: <reason>)` or `(unsure: <reason>)` to its second
  line. A rejected one already shows `(experience: <reason>)`.
- `radar show <id>`: one line `experience: fits | does not fit | unsure — <reason>`.

## Summary lines (D21)

```text
new postings: <T> (location <L>, role <R>, experience <E>, unclear <U>, fit <F>)
fit, hidden as applied: <H>
not checked by experience: <N>
Notion: ok | failed | off
```

`experience <E>` shows only when E > 0. The line N always shows, also when N is 0.

## The Claude Code call

Arguments, environment and working folder: [research.md](../research.md) R2. Timeout: 120 seconds. Stdin holds three
blocks: the rubric as it is, the facts (each with `strength` or `gap`), and the posting as JSON with title, company,
location, department, salary and description. `<` in the JSON is written as `\u003c`, so the text cannot close a
block.

Answer schema:

```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["verdict", "reason"],
  "properties": {
    "verdict": { "enum": ["fits", "does not fit", "unsure"] },
    "reason": { "type": "string", "minLength": 1 }
  }
}
```

The reason is one line in English. A wrong shape is stored as `unsure`, reason `no usable answer`.
