# Quickstart: Fit by experience

Needs `pnpm run db:up` and `pnpm run db:migrate:test`.

**Automated**: `sh .claude/hooks/checks.sh`. No test starts `claude`.

**By hand on the Mac, after merge** (Raman, real Claude Code and real data):

1. **One call with example data (FR-015)**, before the first eval. From an empty folder, run `claude` with the
   arguments and the environment of [research.md](./research.md) R2 (`env -i PATH=… HOME=… USER=… claude …`), with
   `--output-format stream-json --verbose`. Stdin: the example rubric, two invented facts and an invented posting.
   Expect: the `init` event shows no API key source and no tool that can act, and the result has `structured_output`
   with the two fields. Then ask in a second call, with the same switches, to repeat all context that it got besides
   the input. If it shows a name, an e-mail or a folder that is private, stop.
2. `pnpm run db:migrate up`.
3. `pnpm radar facts`. Read the list: no name, contact or client secret.
4. Copy `examples/rubric.example.md` to `rubric.md` and edit it.
5. `pnpm radar check label`, until it says that the set is complete.
6. `pnpm radar check eval`. Expect the numbers and `result: pass`.
7. `pnpm radar check`. Then `pnpm radar new --all`, and wait for the next hourly report.
