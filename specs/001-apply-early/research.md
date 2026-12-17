# Research: Apply early

No `NEEDS CLARIFICATION` is left. Each item: decision, reason, alternatives.

## R1. macOS notification with a click action (B5)

- **Decision**: run `terminal-notifier` with `execFile` and an argument array: `-title`, `-message`, `-open
file://<list file>`. Text is data in argv, never in a shell line (D10). The runner is an input, so tests use a fake.
- **Why**: `osascript -e 'display notification'` has no click action; a click opens Script Editor.
  `terminal-notifier -open` opens the file on click.
- **Alternatives**: `osascript` only (no click, fails B5); `alerter` (same idea, less common); an npm package (new
  dependency, no gain). Not installed now: `brew install terminal-notifier`, a hand check in `quickstart.md`.
- **Risk**: Notification permission can be off for the tool in System Settings. Hand check.

## R2. List file format

- **Decision**: one HTML file per digest, `digest-<UTC timestamp>.html` in the list folder. Every field is escaped
  with `entities`, links are `http(s)` only, no script.
- **Why**: a click opens it in the browser, and links are clickable. Plain text would not make links clickable.
- **Alternatives**: Markdown (needs a viewer); plain `.txt` (opens in an editor, no links).

## R3. Folders

- **Decision**: state and lock in `~/Library/Application Support/job-radar/`; list files in its `digests/`
  subfolder; launchd logs in `~/Library/Logs/job-radar/`. All are inputs with these defaults.
- **Why**: standard macOS places, outside the repository (constitution VI).

## R4. Run lock (B8, D16)

- **Decision**: `run.lock` holds JSON `{pid, startedAt}`. Create with flag `wx`. On `EEXIST` read it: unreadable or
  no fields means dead holder. Holder alive means `isAlive(pid)` is true.
- **isAlive**: `process.kill(pid, 0)` and `ps -p <pid> -o command=` contains `src/app/cli.ts`. The second check
  stops a reused process id from looking alive. The check is an input.
- **Takeover**: `unlink`, then `wx` again; if that fails, another run won, so exit as "locked".
- **Why**: no timer is needed to free the lock after a crash or reboot. No new dependency.
- **Alternatives**: `flock` (not in Node); a lock row in the database (fails when the database is down, FR-005).

## R5. Run state (FR-005)

- **Decision**: `state.json`, written to a temp file and renamed. Fields in `data-model.md`. An unreadable file
  counts as empty state.
- **Why**: works when the database is down; the rename keeps a crash from leaving half a file.

## R6. Schedule (B1, D15)

- **Decision**: a plist with `StartCalendarInterval` `{Minute: 0}`, no `RunAtLoad`, no `StartInterval`. Label
  `com.job-radar.run`. `ProgramArguments`: absolute `process.execPath`, `--env-file-if-exists=.env`,
  `src/app/cli.ts`, `schedule`, `run`. `WorkingDirectory` is the folder of `radar schedule on`. Logs go to
  `StandardOutPath` and `StandardErrorPath`.
- **Load**: `launchctl bootstrap gui/<uid> <plist>`; `bootout gui/<uid>/<label>`. `on` runs `bootout` first and ignores
  its error, so a second `on` leaves one agent.
- **Why**: only a calendar interval joins runs missed in sleep (spec Assumptions). `launchctl load` is deprecated.
- **Plist writing**: a template string with values escaped by `entities`. No plist library.
- **Source**: `man launchd.plist`, `man launchctl`.

## R7. Telegram sender (B6, D10, D12, FR-014)

- **Decision**: `fetch` POST `https://api.telegram.org/bot<token>/sendMessage`, JSON `{chat_id, text,
link_preview_options: {is_disabled: true}}`, no `parse_mode`, `AbortSignal.timeout(15000)`. Delivered means HTTP
  200 and body `ok: true`.
- **Errors**: the sender builds its own error text (`telegram: HTTP 401`, `telegram: timeout`). It never passes on
  a raw `fetch` error, which can hold the URL with the token. A final scrub removes the token from any text
  before it is stored or printed.
- **Source**: Telegram Bot API, `sendMessage`: <https://core.telegram.org/bots/api#sendmessage>.

## R8. Telegram length (B6, FR-015)

- **Decision**: count characters of the final text. Build header, then add posting lines by score until the next
  line, the "and K more" line and the footer would pass 4,096. The footer comes last and is cut to company names
  with "and N more companies" first (FR-015).
- **Why**: the limit counts characters after entity parsing; plain text has none.

## R9. Scoring in the run (B2)

- **Decision**: call `matchAll(db, profile)` without `since`. It scores every open posting, so every candidate gets
  a score.
- **Why**: simplest; no change to `matchAll`. `// shortcut`: rescoring all open postings each hour costs seconds at
  this size. Upgrade: pass `since` when the run takes too long.

## R10. Failure detection (D11)

- **Decision**: `runScheduled` wraps steps 2 to 7 in one `try`. Kinds: `database`, `config`, `scoring`,
  `all-fetches-failed`, `stuck`, `crash`. Each kind has a fixed Telegram text and a next step. The macOS alert and
  state may add the first error line, with the token scrubbed.
- **Why**: error text never reaches Telegram (FR-007).

## R11. Transactions (VIII)

- **Decision**: `src/alert` takes `withTransaction<T>(fn: (db: Db) => Promise<T>): Promise<T>` as input. `src/app`
  implements it with `BEGIN`/`COMMIT`/`ROLLBACK`. Tests pass a fake that runs `fn` on a test transaction.
- **Why**: VIII bans `BEGIN` in `src/alert`; VII allows it in `src/app`.
