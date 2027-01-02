# Job Radar

Postings reach LinkedIn and job boards late. Job Radar reads them straight from the public job-board APIs of
company hiring systems (Greenhouse, Lever, Ashby, Recruitee, Workable, SmartRecruiters, Personio, Teamtailor, BambooHR,
Traffit),
keeps them in Postgres, and tells you what is new, what changed and what closed. Each posting gets a verdict
(`ok` / `unclear` / `drop`) from simple rules, and you can search them by keywords and by meaning (hybrid search:
Postgres full-text + pgvector, merged with reciprocal rank fusion). Postings are scored against your target role,
the ranking is measured on your own labels, and Claude Code reads it all through an MCP server. Embeddings are
computed locally. Only the experience check sends data to an LLM: `radar check`, which you start by hand, or which
the hourly run starts after you turned it on (see [Fit by experience](#fit-by-experience)).

The verdict combines two rules, each stored in its own column. The role rule reads the title: not an engineering job
(manager, sales, designer…), too junior, or an engineering job off the candidate's stack (Android, backend,
Rust…) is `drop`, unless the title also names the own stack ("Full-Stack Engineer, Python" stays). The location
rule keeps Warsaw, remote in Poland and remote in the EU, and drops the US, a required language the candidate does
not speak, on-site elsewhere and remote in a named country other than Poland. A location that offers remote as a
separate option ("Berlin or Remote") is judged by the text: `ok` when it lets you be in Europe, `drop` when it limits
the work to a foreign country, and `unclear` when it does both in different sentences or neither. Both are keyword lists in
`src/enrich/role.ts` and `src/enrich/location.ts`. They land in `role_reason` and `location_verdict`, and
Postgres computes `verdict` from both (a generated column: `drop` when the role does not fit, else the location
verdict), so every query filters on that one column and none can forget a rule. `radar new --all` shows every drop
with its reason. A third input comes from `radar check`. A posting that does not fit your experience is `drop`. For
one that fits, only the location rule counts. Both keyword rules run
on every fetch, so a changed rule applies after the next `radar fetch`. Embedding similarity alone ranked PM and
sales roles at the same company close to frontend ones (0.66 against 0.86), so the title rule runs before scoring.

A third rule only adds a hint: `needs` lists technologies outside the candidate's stack (Angular, Python, React
Native…) that the title names or the text mentions at least twice, and `radar new`, `match` and `show` print it
as `needs: Angular`. It does not change the score: on 72 labels a 0.02 penalty per tag moved only two postings in
the top 20, too few to trust.

## Setup

Needs Node 24+, pnpm and Docker.

```bash
pnpm install
cp .env.example .env
cp companies.example.yaml companies.yaml   # then put your own companies in it
cp profile.example.yaml profile.yaml       # your languages and the files your facts come from
pnpm db:up
pnpm db:migrate up
pnpm db:migrate:test
pnpm test
```

The first `pnpm db:up` creates both databases: `job_radar` and `job_radar_test` (tests never touch the real one).
The first search or fetch downloads the embedding model (`Xenova/bge-small-en-v1.5`, about 35 MB).

## Commands

```bash
pnpm radar companies check          # does every board in companies.yaml answer?
pnpm radar companies probe Spacelift # which ATS does a company use? prints a companies.yaml entry
pnpm radar fetch                    # fetch all boards, store new/changed/closed, embed new postings
pnpm radar embed                    # vectors for postings that have none (after a failed embed or a model change)
pnpm radar new --since 2d           # postings first seen in the last 2 days (drop hidden, --all to show)
pnpm radar search "frontend react"  # hybrid search over open postings
pnpm radar show 6628                # one posting with its full text
pnpm radar facts                    # read your fact files, store the facts with vectors, list them
pnpm radar match                    # score open postings against the target role in profile.yaml
pnpm radar new --sort score         # new postings, best match first
pnpm radar label 1734 fit            # your verdict on a posting (fit or no)
pnpm radar eval                     # how well the ranking puts your fits first
pnpm radar health                   # which companies are broken or silent, filter drops, load times
pnpm radar check                    # check new postings against your experience (Claude Code)
pnpm radar check label              # label about 30 fresh postings for the check
pnpm radar check eval               # does the check agree with your labels?
pnpm radar check auto on            # let the hourly run check new postings (auto off stops it)
pnpm api                            # HTTP API on http://localhost:3000
```

A company's first fetch is stored as a baseline: those postings were open before the radar saw them, so
`radar new` does not list them. `radar check` does take the open ones whose title passes the title rule, and a
report sends one after the check or you say that it fits. Companies removed from `companies.yaml` are hidden on the
next fetch.

## Apply early (alerts every hour)

The radar can run in the background. Every full hour it fetches and scores postings. When new postings fit, it
sends an alert to a macOS notification and, if you set it up, to Telegram. A click on the notification opens a
list of the postings in your browser. After your first `radar check`, an alert holds only postings that fit (see
[Fit by experience](#fit-by-experience)).

```bash
pnpm radar schedule on      # install the launchd agent (a run at every full hour)
pnpm radar schedule status  # last run, delivery errors, Telegram on or off, a run in progress
pnpm radar schedule off     # remove the agent
pnpm radar notify test      # send a test alert to each channel
pnpm radar lag --since 7d   # how late the alerts are (default 7d)
```

`radar lag` shows the median and worst time for three intervals: publication to first seen, first seen to alert,
and publication to alert. It also lists the adapters that give no publication date.

The launchd agent pins the absolute node path. After a Node or nvm upgrade, run `radar schedule on` again.

On macOS, a scheduled run stops idle sleep with `caffeinate` while it works (30 minutes at most). It does not keep the Mac awake with a closed lid or in a dark wake (a short background wake with the screen off).

**Mac alerts.** Install `terminal-notifier` (`brew install terminal-notifier`). Without it, the alert still shows through
`osascript`, but a click does nothing.

**Telegram (optional).** Write to `@BotFather`, send `/newbot`, and copy the bot token. Send any message to your bot, then open `https://api.telegram.org/bot<token>/getUpdates` and copy `chat.id`. Put both in `.env`:

```bash
TELEGRAM_BOT_TOKEN=...
TELEGRAM_CHAT_ID=...
```

If one value is empty, Telegram stays off and `radar schedule status` says which one is missing.

A manual `radar fetch` and a scheduled run share one lock. If another run is in progress (a scheduled run or another `radar fetch`), `radar fetch` stops
and prints a message. The exit code is 1. A manual fetch sends no alert.

Checks by hand (they need a real Mac, so tests do not cover them): see
[quickstart.md](specs/001-apply-early/quickstart.md).

## Health of the companies

A company can stop giving postings without a clear sign. The hourly Telegram message has one health line, only when
something is broken:

- A company is **failing** when it had no good load for 24 hours and has at least 3 errors since the last good load. A
  good load is a load without an error.
- A company is **silent** when it had 5 or more open postings and now has 0 for 24 hours.

The line comes when a new problem appears, and then once a day while a problem lasts. Each line covers all problems
that are not older than 7 days, so a new problem also brings the older ones. The 7 days of a problem start with the
first line that Telegram accepted. When there are too many problems for one line, it names some of them and gives the
count of the others (`and K more`). After 7 days, only `radar health` shows a problem. Without Telegram, the 7 days do
not start, and each list file has the line.

`pnpm radar health` prints:

- the age of the last good load;
- failing and silent companies, and the text of the last error of each failing company;
- companies whose last load failed;
- companies with no open postings, or no new posting for 30 days;
- companies that discovery dropped in the last 30 days;
- how many postings of the last 7 days each filter dropped, by the verdicts of today;
- the 5 companies with the slowest loads of the last 7 days.

The command only reads. It sends nothing, and it does not count as a shown line. It exits with 0 when it prints the
report, also with problems. It exits with 1 when it cannot read the database.

## Fit by experience

A title rule can drop a good job or keep a bad one. `radar check` sends each new posting with an `ok` or `unclear`
location to Claude Code (`claude -p`, on your subscription, with no API key). The call holds your rubric, the facts
from your fact files and the text of that one posting. The answer is `fits`, `does not fit` or `unsure`, with a
one-line reason. The next hourly report sends the postings that fit, with the reason. Rejected postings are not sent.
A posting older than 30 days (by its publish date, or by the day the radar first saw it) is not sent and not checked,
even when it fits. `radar new` and search still find it.
The hourly run starts a check only after you turned that on (see [Automatic check](#automatic-check)). Its summary
shows how many postings are not checked, and how many of them have a fitting title. After your first check, a posting
is sent only when the check or you say that it fits. Until then it waits, and `radar new` lists it.

Setup, one time:

1. Run `pnpm db:migrate up`.
2. Make one call by hand with invented data, before the first real call. Follow step 1 of the
   [quickstart](specs/005-experience-fit/quickstart.md). It uses the real `claude -p` with your subscription sign-in.
   No API key and none of your user settings must enter the call. A second call asks what else Claude Code sent. If
   that answer shows private data, stop.
3. Run `pnpm radar facts` and read the list. No fact can hold a name, contacts or a client's secret. The list of
   private words does not catch names. The list shows only the first 140 characters of each fact, but the whole fact
   goes to Anthropic. Read your fact files too.
4. Copy `examples/rubric.example.md` to `rubric.md` and edit it. Git ignores `rubric.md`.
5. Run `pnpm radar check label` and answer for about 30 postings. It shows no verdict, so the labels are your own.
6. Run `pnpm radar check eval`. It must print `result: pass`: the check agrees with at least 80% of your labels and
   rejects at most 10% of your fits.

Then run `pnpm radar check` when you want. It shows the number of postings and waits for your yes. While it works, one
line that updates in place counts the calls, for example `checking 37 of 120`; `radar check eval` shows it too. At the
end it asks you about the unsure ones, and about each fit whose location is unclear. An unclear location is not sent
without your yes. Your answer is final. After a change to your facts or rubric, it also offers to check the rejected
postings again. It stops after two failed calls in a row and keeps the finished verdicts.

A check needs a new eval after a change of its instructions or model, with 30 new labels. `radar check`,
`check label`, `check eval` and `check auto on` need a terminal. Only one of them runs at a time. `radar new --all`
and `radar show <id>` show each reason.

### Automatic check

By default, you start each check. To let the hourly run check new postings, do the setup above, run `radar check`
one time, then run `pnpm radar check auto on`. It shows what goes to Anthropic and asks for a yes.
`pnpm radar check auto off` turns it off: no new call starts.

- **What is sent, and when:** each hourly run checks new postings whose title passes the title rule, with no
  question. Each call sends your whole rubric, your facts and the text of one posting to Anthropic.
- **Daily maximum:** 30 calls per local day. A failed call counts.
- **First report:** after a run with a waiting posting, the hourly summary must show
  `automatic check: ok, <K> of 30 calls today`, with K above 0 and without `last call failed`.
  `radar schedule status` shows the same state.
- **After a new fact:** run `pnpm radar facts` and read the list. New facts go out with no new question.

## HTTP API

- `GET /postings?q=&since=2d&includeDropped=false&limit=20&cursor=` — newest first with keyset (cursor)
  pagination; with `q`, search results (one page).
- `GET /postings/:id` — one posting with its full text, or 404.
- `GET /matches?since=2d&version=&limit=20` — best-scored postings (after `radar match`), with the facts they match.

## Matching and evaluation

`profile.yaml` (gitignored, see `profile.example.yaml`) holds your target role in one line, your languages, and the
markdown files your facts come from (one fact per `###` entry). `radar facts` stores the facts with vectors; facts
with a private word (salary, pay, compensation, PLN, zł, EUR, ZUS, UoP, visa, residence, permit…) are skipped. `radar match` scores each open posting by how close it is
to the target role and keeps the three facts it is unusually close to as evidence.

Why the target role and not the facts: measured on 5,819 real postings grouped by title, a random frontend posting
outscored a random backend one 74% of the time with the target role, and only 60% with the facts (50% is a coin
flip). The facts read as "an engineer" in general.

`radar label <id> fit|no` and `radar eval` measure the ranking on your own verdicts. First numbers, 15 labels from the
top of the list (too few to trust much yet):

| target role                                                        | precision@10 | random order |
| ------------------------------------------------------------------ | ------------ | ------------ |
| Senior Frontend or Full-Stack Engineer: React, TypeScript, Node.js | 50%          | 67%          |
| Senior Frontend or Full-Stack Engineer: React, TypeScript          | 70%          | 67%          |

"Node.js" in the target pulled backend roles above full-stack ones; removing it moved them down.

## Claude Code (MCP)

`src/app/mcp-server.ts` is an MCP server over stdio with five tools: `search_postings`, `new_matches`,
`get_posting`, `match_context` and `label_posting`. No tool calls an LLM: `match_context` returns a posting with
its closest strengths and the candidate's gaps, and Claude Code writes the explanation, told to cite fact ids and to
say "no evidence" when a requirement has no fact. Add it to Claude Code (see `examples/mcp.json`):

```bash
claude mcp add radar -- node --env-file=$PWD/.env $PWD/src/app/mcp-server.ts
```

Then ask "what's new for me in the last 2 days?" and "explain the fit for posting 6628".

**Privacy:** the repo ships example files only. Your `profile.yaml`, `companies.yaml`, `.env` and fact files stay
local; the radar reads fact files but never stores a fact with a private marker, and no tool returns them.
The experience check (`radar check`, its eval and the automatic check) sends the rubric, the facts (without the
private ones) and posting text to Anthropic. The rubric and
the facts go as you wrote them. The radar adds no contacts, CV files or `.env` values.

## Sources

Only public, unauthenticated job-board endpoints; no scraping.

| ATS             | Endpoint                                                                                                  |
| --------------- | --------------------------------------------------------------------------------------------------------- |
| Greenhouse      | `boards-api.greenhouse.io/v1/boards/{board}/jobs?content=true`                                            |
| Lever           | `api.lever.co/v0/postings/{board}?mode=json`                                                              |
| Ashby           | `api.ashbyhq.com/posting-api/job-board/{board}?includeCompensation=true`                                  |
| Recruitee       | `{board}.recruitee.com/api/offers/`                                                                       |
| Workable        | `apply.workable.com/api/v1/widget/accounts/{board}?details=true`                                          |
| SmartRecruiters | `api.smartrecruiters.com/v1/companies/{board}/postings`, then `…/postings/{id}` per posting               |
| Personio        | `{board}.jobs.personio.de/xml?language=en` and `{board}.jobs.personio.de/xml`                             |
| Teamtailor      | `{board}/jobs.json`, where the board is the career site host (`{slug}.teamtailor.com` or a custom domain) |
| BambooHR        | `{board}.bamboohr.com/careers/list`, then `…/careers/{id}/detail` per posting                             |
| Traffit         | `{board}.traffit.com/public/job_posts/published`, paged by request headers                                |

Workable returns no description without `details=true`. SmartRecruiters lists postings without descriptions, so
each posting costs one more request. Personio's English feed has empty descriptions for postings with no English
version, so the radar reads both feeds and falls back to the posting's own language. BambooHR, like SmartRecruiters, lists
postings without descriptions. Traffit's `options` also carry company-defined fields, some of them internal
recruiter notes; the adapter never reads them.

To find a company's board, `pnpm radar companies probe "CD Projekt RED" Spacelift` tries the name as a board on
every ATS and prints ready `companies.yaml` entries. A company on another system (Workday, SAP SuccessFactors, eRecruiter, its
own site) is not found; check its careers page. Workday is left out on purpose: its career-site JSON answers `curl`
but returns HTTP 429 to scripted clients, a sign it does not want them.
