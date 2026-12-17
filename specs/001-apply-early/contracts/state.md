# State and file contract

- Agent file: `~/Library/LaunchAgents/com.job-radar.run.plist`. `StartCalendarInterval` `{Minute: 0}`. No `RunAtLoad`,
  no `StartInterval`, no secret. Values are XML-escaped.
- State: `state.json` and `run.lock` in the state folder. Shapes in [data-model.md](../data-model.md).
- List file: `digests/digest-<timestamp>.html`. Fields escaped, links `http(s)` only, no script. Each row: title,
  company, score or "no score", age, link.
- The token never appears in any of these, in logs, or in output (FR-014).
