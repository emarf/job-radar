import type { Command } from 'commander';
import type pg from 'pg';
import { cleanField } from '../alert/text.ts';
import type { Db } from '../db.ts';
import {
  listDropped,
  listLoadTimes,
  readLoads,
} from '../query/health-report.ts';
import {
  entryText,
  listCompanyHealth,
  problemsOf,
  stamp,
  type CompanyHealth,
} from '../query/health.ts';
import { countWindow } from '../query/summary-counts.ts';

export type HealthDeps = {
  now: () => Date;
  openDb: () => Promise<
    Db & Pick<pg.Client, 'end' | 'on' | 'removeAllListeners'>
  >;
  log: (text: string) => void;
  error: (line: string) => void;
  setExitCode: (code: number) => void;
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const OLD_AFTER = 24 * HOUR;
const NAME_WIDTH = 16;

const day = (date: Date) => stamp(date).slice(0, 10);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function ago(ms: number): string {
  if (ms < HOUR)
    return `${plural(Math.max(0, Math.floor(ms / MINUTE)), 'minute')} ago`;
  if (ms < 2 * DAY) return `${plural(Math.floor(ms / HOUR), 'hour')} ago`;
  return `${plural(Math.floor(ms / DAY), 'day')} ago`;
}

// "48 s", "3 min 5 s", "2 h 11 min"
function duration(seconds: number): string {
  const s = Math.round(seconds);
  if (s < 60) return `${s} s`;
  const [big, small] =
    s < 3600
      ? [`${Math.floor(s / 60)} min`, s % 60 && `${s % 60} s`]
      : [
          `${Math.floor(s / 3600)} h`,
          Math.floor(s / 60) % 60 && `${Math.floor(s / 60) % 60} min`,
        ];
  return small ? `${big} ${small}` : big;
}

// spec 007-radar-health D10: a company name is outside text
function row(name: string, text: string): string {
  const clean = cleanField(name);
  const column =
    clean.length < NAME_WIDTH - 1 ? clean.padEnd(NAME_WIDTH) : `${clean}  `;
  return `  ${column}${text}`;
}

// spec 007-radar-health D13: an empty list has no section
const section = (title: string, rows: string[]) =>
  rows.length ? [`${title}: ${rows.length}`, ...rows] : [];

function listRows<K extends CompanyHealth['kind']>(
  list: CompanyHealth[],
  kind: K,
  text: (entry: Extract<CompanyHealth, { kind: K }>) => string,
): string[] {
  return list
    .filter((h): h is Extract<CompanyHealth, { kind: K }> => h.kind === kind)
    .map((h) => row(h.name, text(h)));
}

async function healthReport(db: Db, now: Date): Promise<string> {
  const loads = await readLoads(db);
  if (!loads.any) return 'No load yet. Run radar fetch.';
  const list = await listCompanyHealth(db, now);
  const dropped = await listDropped(db, now);
  const counts = await countWindow(db, new Date(now.getTime() - 7 * DAY), now);
  const times = await listLoadTimes(db, now);

  // spec 007-radar-health D12: a radar that stands still adds no errors, so the lists alone look healthy
  const { lastGood } = loads;
  const age = lastGood && now.getTime() - lastGood.getTime();
  const old = age === null || age > OLD_AFTER;
  const header = [
    `job-radar health, ${stamp(now)}`,
    lastGood
      ? `last good load: ${stamp(lastGood)} (${ago(age!)})`
      : 'last good load: never',
    ...(old ? ['The data is old. Check radar schedule status.'] : []),
  ];

  // spec 007-radar-health D4, D16: the problems of the line, plus the error text, which only the terminal gets
  const problems = problemsOf(list).map((p) =>
    row(
      p.name,
      p.kind === 'failing' && p.lastError
        ? `${entryText(p)}, last error: ${cleanField(p.lastError)}`
        : entryText(p),
    ),
  );
  const lists = [
    ...section(
      'LAST LOAD FAILED',
      listRows(
        list,
        'last-failed',
        (h) =>
          `${plural(h.errors, 'error')}, ${h.lastGood ? `last good load ${stamp(h.lastGood)}` : 'no good load yet'}`,
      ),
    ),
    ...section(
      'NO OPEN POSTINGS',
      listRows(list, 'no-open', (h) =>
        h.since ? `since ${stamp(h.since)}` : 'never had one',
      ),
    ),
    ...section(
      'NO NEW POSTING FOR 30 DAYS',
      listRows(list, 'no-new', (h) => `newest first seen ${day(h.newest)}`),
    ),
    ...section(
      'DROPPED AUTOMATICALLY IN THE LAST 30 DAYS',
      dropped.map((d) =>
        row(d.name, `${day(d.endedAt)}, ${cleanField(d.reason)}`),
      ),
    ),
  ];

  const blocks = [
    header,
    problems.length
      ? section('PROBLEMS', problems)
      : old
        ? []
        : ['No problems found.'],
    lists,
    // spec 007-radar-health D9: verdicts as they are now, the set of the hourly summary
    [
      'FILTERS: postings first seen in the last 7 days and open now',
      `  new ${counts.total} = location ${counts.location} + role ${counts.role} + experience ${counts.experience} + unclear ${counts.unclear} + fit ${counts.fit}`,
      '  These are the verdicts of today, not those of the day when each posting came.',
    ],
    times.length
      ? [
          'LOAD TIMES: good loads of the last 7 days, 5 slowest companies',
          ...times.map((t) =>
            row(
              t.name,
              `median ${duration(t.median)}, longest ${duration(t.longest)}`,
            ),
          ),
          '  A time can include sleep of the computer. The radar cannot tell sleep from a slow load.',
        ]
      : ['LOAD TIMES: no good load in the last 7 days'],
    ['See also: radar schedule status'],
  ];
  return blocks
    .filter((b) => b.length)
    .map((b) => b.join('\n'))
    .join('\n\n');
}

// spec 007-radar-health D14: reads only. No lock, no send, no state write.
export function registerHealthCommands(program: Command, d: HealthDeps): void {
  program
    .command('health')
    .description(
      'show failing and silent companies, filter drops and load times',
    )
    .action(async () => {
      // spec 007-radar-health D13: exit code 1 only when there is no report
      const fail = (line: string) => {
        d.error(line);
        d.setExitCode(1);
      };
      let db;
      try {
        db = await d.openDb();
      } catch {
        return fail(
          'The database is not reachable. Start it with pnpm run db:up.',
        );
      }
      // spec 007-radar-health D13: connect() logs the raw error of a lost connection, and here only the fixed
      // text may show. A listener must stay, else the event stops the process.
      db.removeAllListeners('error');
      db.on('error', () => {});
      try {
        d.log(await healthReport(db, d.now()));
      } catch {
        fail('The health data cannot be read.');
      } finally {
        await db.end().catch(() => {});
      }
    });
}
