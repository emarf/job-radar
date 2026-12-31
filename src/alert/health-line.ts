import { entryText, type Problem } from '../query/health.ts';
import type { HealthState } from './state.ts';
import { cleanField } from './text.ts';

const HOUR = 3_600_000;
const EXPIRES_AFTER = 7 * 24 * HOUR;
// less than 24 hours: runs do not start at the exact second
const DUE_AFTER = 23.5 * HOUR;
const LINE_MAX = 600;

const keyOf = (p: Problem) => `${p.companyId}:${p.kind}`;

function lineText(entries: string[], shown: number): string {
  const rest = entries.length - shown;
  return [
    `health: ${entries.length} problem${entries.length === 1 ? '' : 's'}.`,
    ...entries.slice(0, shown).map((e) => `${e}.`),
    ...(rest ? [`and ${rest} more.`] : []),
    'More: radar health',
  ].join(' ');
}

// spec 007-radar-health D5: `now` is the start of the run. The caller stores `ifShown` only when Telegram
// accepted a message with the line, else `ifNotShown`.
export function planHealthLine(
  problems: Problem[],
  state: HealthState,
  now: Date,
  telegramOn: boolean,
): { line: string | null; ifShown: HealthState; ifNotShown: HealthState } {
  // ended problems leave the state; an expired one stays while it lasts, so it does not start again
  const firstShown: Record<string, string> = {};
  for (const p of problems) {
    const at = state.firstShown[keyOf(p)];
    if (at !== undefined) firstShown[keyOf(p)] = at;
  }
  const isNew = (p: Problem) => firstShown[keyOf(p)] === undefined;
  const live = problems.filter(
    (p) =>
      isNew(p) ||
      now.getTime() - Date.parse(firstShown[keyOf(p)]) < EXPIRES_AFTER,
  );

  // without Telegram no line counts as shown, so each list file has it (D7)
  const age = state.lastShownAt
    ? now.getTime() - Date.parse(state.lastShownAt)
    : null;
  const due =
    live.length > 0 &&
    (!telegramOn ||
      live.some(isNew) ||
      age === null ||
      age >= DUE_AFTER ||
      age < 0);

  // spec 007-radar-health D7: new problems first, then by name; FR-003, FR-004
  const entries = live
    .map((p) => ({ problem: p, name: cleanField(p.name) }))
    .sort(
      (a, b) =>
        Number(isNew(b.problem)) - Number(isNew(a.problem)) ||
        a.name.localeCompare(b.name),
    )
    .map(({ problem, name }) => `${name}: ${entryText(problem)}`);
  let shown = entries.length;
  while (shown > 0 && lineText(entries, shown).length > LINE_MAX) shown--;

  // problems behind "and K more" count as shown too
  const at = now.toISOString();
  return {
    line: due ? lineText(entries, shown) : null,
    ifShown: {
      lastShownAt: at,
      firstShown: {
        ...firstShown,
        ...Object.fromEntries(live.filter(isNew).map((p) => [keyOf(p), at])),
      },
    },
    ifNotShown: {
      ...(state.lastShownAt ? { lastShownAt: state.lastShownAt } : {}),
      firstShown,
    },
  };
}
