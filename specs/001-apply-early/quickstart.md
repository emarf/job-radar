# Quickstart: check Apply early

## Automatic

```sh
pnpm run db:up && pnpm run db:migrate:test
pnpm run typecheck && pnpm run format:check && pnpm run test
```

The tests use fakes for time, folders, process check, `launchctl`, notifier and Telegram.

## By hand, once (FR-013). Record each result in the PR.

1. `brew install terminal-notifier`. Put the bot token and chat id in `.env`. `pnpm radar notify test`: a macOS
   notification and a Telegram message arrive.
2. Click the macOS notification of a real digest: the list file opens in the browser.
3. `pnpm radar schedule on`. `launchctl print gui/$(id -u)/com.job-radar.run` shows the agent. At the next full
   hour a run starts (see `~/Library/Logs/job-radar/`).
4. Sleep the Mac across two full hours. After wake, exactly one run starts.
5. Stop Docker. At the next run both channels get the database alert. Start it with `pnpm run db:up`.
6. `pnpm radar schedule off`: the agent file is gone.
