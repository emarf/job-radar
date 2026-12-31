import { describe, expect, it } from 'vitest';
import type { Problem } from '../query/health.ts';
import { planHealthLine } from './health-line.ts';
import { readHealthState, type HealthState } from './state.ts';

const H = 3_600_000;
const D = 24 * H;
// local constructor: the stamps in the line are local time
const T0 = new Date(2026, 11, 20, 10, 0);
const after = (ms: number) => new Date(T0.getTime() + ms);
const SINCE = new Date(2026, 11, 19, 9, 2);
const EMPTY: HealthState = { firstShown: {} };

function failing(companyId: number, name: string, everGood = true): Problem {
  return {
    companyId,
    name,
    kind: 'failing',
    since: SINCE,
    everGood,
    errors: 30,
    lastError: 'HTTP 500 secret',
  };
}
const silent = (companyId: number, name: string): Problem => ({
  companyId,
  name,
  kind: 'silent',
  since: SINCE,
  before: 40,
});
const A = failing(1, 'Acme Robotics');
const B = silent(2, 'Blue Yak');

// one run that Telegram accepts, or that has nothing to send
function runner(start: HealthState = EMPTY) {
  let state = start;
  return (problems: Problem[], now: Date) => {
    const plan = planHealthLine(problems, state, now, true);
    state = plan.line ? plan.ifShown : plan.ifNotShown;
    return plan.line;
  };
}

// hours after T0 of the runs that sent a line
function lineHours(runs: number, problems: Problem[]): number[] {
  const run = runner();
  return Array.from({ length: runs }, (_, h) => h).filter((h) =>
    run(problems, after(h * H)),
  );
}

describe('the text', () => {
  it('FR-003: no good load, one problem', () => {
    expect(planHealthLine([A], EMPTY, T0, true).line).toBe(
      'health: 1 problem. Acme Robotics: no good load since 2026-12-19 09:02 (30 errors). More: radar health',
    );
  });

  it('FR-003: no good load yet and 0 open postings, two problems, no error text', () => {
    const c = failing(3, 'Cedar Labs', false);
    expect(planHealthLine([B, c], EMPTY, T0, true).line).toBe(
      'health: 2 problems. Blue Yak: 0 open postings since 2026-12-19 09:02, 40 before. ' +
        'Cedar Labs: no good load yet, first try 2026-12-19 09:02 (30 errors). More: radar health',
    );
  });

  it('FR-004: a name loses line breaks, controls and direction marks', () => {
    const bad = silent(1, 'Acme\n\r\u001b\u202e\u200fRobotics\u2028x');
    const { line } = planHealthLine([bad], EMPTY, T0, true);
    expect(line).toContain('Acme     Robotics x: 0 open postings');
  });

  it('no problem: no line, and the state is empty', () => {
    const plan = planHealthLine([], EMPTY, T0, true);
    expect(plan.line).toBeNull();
    expect(plan.ifNotShown).toEqual(EMPTY);
  });

  it('D7: new problems come first, then by name', () => {
    const c = failing(3, 'Cedar Labs');
    const d = failing(4, 'Dune Soft');
    const state = planHealthLine([A, B], EMPTY, T0, true).ifShown;
    const { line } = planHealthLine([d, A, c, B], state, after(D), true);
    const at = ['Cedar', 'Dune', 'Acme', 'Blue'].map((n) => line!.indexOf(n));
    expect(at).toEqual([...at].sort((x, y) => x - y));
    expect(at[0]).toBeGreaterThan(0);
  });
});

describe('D7: 600 characters', () => {
  // four entries with names long enough to give a line of exactly `length` characters
  function problemsFor(length: number): Problem[] {
    const make = (sizes: number[]) =>
      sizes.map((n, i) => failing(i, `${i}`.repeat(n)));
    const short = planHealthLine(make([1, 1, 1, 1]), EMPTY, T0, true).line!;
    const extra = length - short.length;
    return make(
      [0, 1, 2, 3].map(
        (i) => 1 + Math.floor(extra / 4) + (i < extra % 4 ? 1 : 0),
      ),
    );
  }

  it('600 characters: every entry is in the line', () => {
    const { line } = planHealthLine(problemsFor(600), EMPTY, T0, true);
    expect(line).toHaveLength(600);
    expect(line).not.toContain('more.');
  });

  it('601 characters: the last entry is cut', () => {
    const { line } = planHealthLine(problemsFor(601), EMPTY, T0, true);
    expect(line!.length).toBeLessThanOrEqual(600);
    expect(line).toMatch(/\(30 errors\)\. and 1 more\. More: radar health$/);
    expect(line).toContain('health: 4 problems.');
    expect(line).not.toContain('333');
  });

  it('60 long names: all count as shown and expire together', () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      failing(i, `${i} ${'𝔸'.repeat(200)}`),
    );
    const first = planHealthLine(many, EMPTY, T0, true);
    expect(first.line!.length).toBeLessThanOrEqual(600);
    const k = Number(/and (\d+) more\./.exec(first.line!)![1]);
    expect(first.line!.split('(30 errors)')).toHaveLength(60 - k + 1);
    expect(Object.keys(first.ifShown.firstShown)).toHaveLength(60);

    const before = planHealthLine(many, first.ifShown, after(7 * D - 1), true);
    expect(before.line).toContain('health: 60 problems.');
    const then = planHealthLine(many, first.ifShown, after(7 * D), true);
    expect(then.line).toBeNull();
  });
});

describe('D5: when the line is due', () => {
  const shown = planHealthLine([A], EMPTY, T0, true).ifShown;
  const due = (ms: number) =>
    planHealthLine([A], shown, after(ms), true).line !== null;

  it('23 h 30 min after the last line: due; 1 ms before: not', () => {
    expect(due(23.5 * H - 1)).toBe(false);
    expect(due(23.5 * H)).toBe(true);
  });

  it('a last line in the future makes it due', () => {
    expect(due(0)).toBe(false);
    expect(due(-1)).toBe(true);
  });

  it('a state without a last line time is due', () => {
    const state = { firstShown: shown.firstShown };
    expect(planHealthLine([A], state, T0, true).line).not.toBeNull();
  });

  it('7 days after the first line: expired; 1 ms before: not', () => {
    const state = { ...shown, lastShownAt: after(6 * D).toISOString() };
    const at = (ms: number) => planHealthLine([A], state, after(ms), true);
    expect(at(7 * D - 1).line).not.toBeNull();
    expect(at(7 * D).line).toBeNull();
    // the key stays while the problem lasts
    expect(at(30 * D).ifNotShown.firstShown).toEqual(shown.firstShown);
    expect(at(30 * D).ifShown.firstShown).toEqual(shown.firstShown);
  });

  it('the times are the given run start, and ifNotShown adds none', () => {
    const plan = planHealthLine([A], EMPTY, T0, true);
    expect(plan.ifShown).toEqual({
      lastShownAt: T0.toISOString(),
      firstShown: { '1:failing': T0.toISOString() },
    });
    expect(plan.ifNotShown).toEqual(EMPTY);
    expect(planHealthLine([A, B], shown, after(H), true).ifNotShown).toEqual(
      shown,
    );
  });

  it('a damaged state: the line is due and the 7 days start again', () => {
    const state = readHealthState({
      health: { lastShownAt: 'x', firstShown: shown.firstShown },
    });
    const plan = planHealthLine([A], state, after(10 * D), true);
    expect(plan.line).not.toBeNull();
    expect(plan.ifShown.firstShown['1:failing']).toBe(
      after(10 * D).toISOString(),
    );
  });

  it('without Telegram a live problem is always due, an expired one is not', () => {
    const at = (ms: number) => planHealthLine([A], shown, after(ms), false);
    expect(at(H).line).not.toBeNull();
    expect(at(7 * D).line).toBeNull();
  });
});

describe('story 1', () => {
  it('S1.4: the next line comes at the same time the next day', () => {
    expect(lineHours(49, [A])).toEqual([0, 24, 48]);
  });

  it('S1.5: a new problem gives a line at once, and the daily time moves', () => {
    const run = runner();
    run([A], T0);
    const line = run([A, B], after(6 * H));
    expect(line).toContain('2 problems. Blue Yak:');
    expect(line).toContain('Acme Robotics:');
    expect(run([A, B], after(D))).toBeNull();
    expect(run([A, B], after(D + 6 * H))).not.toBeNull();
  });

  it('S1.9: 7 lines, one a day, then none from day 8', () => {
    expect(lineHours(300, [A])).toEqual([0, 24, 48, 72, 96, 120, 144]);
  });

  it('SC-001: 3 lines in 72 hourly runs and 7 in 240', () => {
    expect(lineHours(72, [A])).toHaveLength(3);
    expect(lineHours(240, [A])).toHaveLength(7);
  });

  it('S1.10: an expired problem is not named or counted', () => {
    const run = runner();
    run([A], T0);
    const line = run([A, B], after(8 * D));
    expect(line).toContain('health: 1 problem. Blue Yak:');
    expect(line).not.toContain('Acme');
  });

  it('S1.11: a new kind after expiry gives a line at once and new 7 days', () => {
    const run = runner();
    run([silent(1, 'Acme Robotics')], T0);
    expect(run([A], after(8 * D))).toContain('no good load since');
    expect(run([A], after(14 * D))).not.toBeNull();
    expect(run([A], after(15 * D))).toBeNull();
  });

  it('S1.11: a problem that ended and came back is new', () => {
    const run = runner();
    run([A], T0);
    expect(run([A], after(8 * D))).toBeNull();
    expect(run([], after(8 * D + H))).toBeNull();
    expect(run([A], after(8 * D + 2 * H))).not.toBeNull();
    expect(run([A], after(14 * D))).not.toBeNull();
  });
});
