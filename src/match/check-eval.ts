import { cleanField } from '../alert/text.ts';
import type { Db } from '../db.ts';
import {
  listEvalItems,
  listHardCases,
  type EvalRecord,
  type LabeledPosting,
} from '../query/experience.ts';
import {
  buildInput,
  CHECK_VERSION,
  DESIGN_DATE,
  fingerprint,
  type ExperienceVerdict,
} from './check-input.ts';
import {
  callClaude,
  callEachShown,
  type ProcessRunner,
} from './claude-runner.ts';
import { saveEval } from './experience-store.ts';
import type { Label } from './evaluate.ts';
import type { Fact } from './profile.ts';
import type { Terminal } from './terminal.ts';

const MIN_LABELS = 30;
const MIN_OF_EACH = 5;

// Asks until the reply is one of the choices; null when the input is closed.
export async function askOne(
  term: Terminal,
  question: string,
  choices: string[],
): Promise<string | null> {
  for (;;) {
    const reply = await term.ask(question);
    if (reply === null) return null;
    const choice = reply.trim().toLowerCase();
    if (choices.includes(choice)) return choice;
  }
}

// spec 005-experience-fit D13: what the label set still needs; null when it is complete
export function missingLabels(items: { label: Label }[]): string | null {
  if (items.length < MIN_LABELS)
    return `need ${MIN_LABELS - items.length} more labels`;
  for (const label of ['fit', 'no'] as const) {
    const n = items.filter((i) => i.label === label).length;
    if (n < MIN_OF_EACH) return `need ${MIN_OF_EACH - n} more ${label} labels`;
  }
  return null;
}

type Judged = Pick<LabeledPosting, 'label' | 'labeledAt' | 'roleReason'> & {
  verdict: ExperienceVerdict;
};

// "unsure" is never the same answer as the owner's
const agrees = (i: { label: Label; verdict: ExperienceVerdict }) =>
  i.verdict === (i.label === 'fit' ? 'fits' : 'no');

// integer arithmetic: at least 80% agree, at most 10% of the fits rejected, rounded up
const neededAgreed = (labels: number) => Math.ceil((labels * 4) / 5);
const allowedRejected = (fits: number) => Math.ceil(fits / 10);

// spec 005-experience-fit D13: the numbers of one eval and the pass rule
export function evalNumbers(items: Judged[]) {
  const times = items.map((i) => i.labeledAt.getTime());
  const fits = items.filter((i) => i.label === 'fit').length;
  const agreed = items.filter(agrees).length;
  const fitsRejected = items.filter(
    (i) => i.label === 'fit' && i.verdict === 'no',
  ).length;
  return {
    labels: items.length,
    fits,
    nos: items.length - fits,
    oldest: new Date(Math.min(...times)),
    newest: new Date(Math.max(...times)),
    agreed,
    fitsRejected,
    unsure: items.filter((i) => i.verdict === 'unsure').length,
    titleRuleAgreed: items.filter(
      (i) => (i.roleReason === null) === (i.label === 'fit'),
    ).length,
    passed:
      missingLabels(items) === null &&
      agreed >= neededAgreed(items.length) &&
      fitsRejected <= allowedRejected(fits),
  };
}

const localDay = (iso: string) => {
  const d = new Date(iso);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

// The stored numbers as text; `radar check` shows them too when the last eval did not pass.
export function evalLines(r: EvalRecord): string[] {
  return [
    `labels: ${r.labels} (${r.fits} fit, ${r.nos} no), ${localDay(r.oldest)} to ${localDay(r.newest)}`,
    `agreed: ${r.agreed} of ${r.labels}, needed ${neededAgreed(r.labels)}`,
    `fits rejected: ${r.fitsRejected} of ${r.fits}, allowed ${allowedRejected(r.fits)}`,
    `unsure: ${r.unsure}`,
    `the title rule agrees: ${r.titleRuleAgreed} of ${r.labels}`,
    `result: ${r.passed ? 'pass' : 'fail'}`,
  ];
}

const CHECK_SAYS = {
  fits: 'check fits',
  no: 'check does not fit',
  unsure: 'check unsure',
};

// spec 005-experience-fit D13, FR-012: compares the check with the owner's labels. It writes no experience
// verdict, only the eval result. The caller tests the terminal, the lock, the rubric and the facts.
// Returns the exit code.
export async function runEval(
  db: Db,
  term: Terminal,
  opts: {
    now: () => Date;
    rubric: string;
    facts: Fact[];
    run: ProcessRunner;
    env: Record<string, string | undefined>;
  },
): Promise<0 | 1> {
  const items = await listEvalItems(db, DESIGN_DATE);
  const missing = missingLabels(items);
  if (missing) {
    term.print(missing);
    return 1;
  }
  const hard = await listHardCases(db);
  const all = [...items, ...hard];
  const reply = await askOne(
    term,
    `${all.length} calls (${items.length} labels, ${hard.length} answers to unsure). Run? [y / n]`,
    ['y', 'n'],
  );
  if (reply !== 'y') return 0;

  const answers = new Map<
    number,
    { verdict: ExperienceVerdict; reason: string }
  >();
  const { failed, stopped } = await callEachShown(
    term,
    all,
    (p) =>
      callClaude(opts.run, opts.env, buildInput(opts.rubric, opts.facts, p)),
    async (p, answer) => {
      answers.set(p.id, answer);
    },
  );
  if (stopped)
    term.print(
      `stopped: ${answers.size} of ${all.length} checked. Run \`claude\` once by hand to see the error.`,
    );
  // research.md R6: a pass on fewer answers would break D13, so nothing is stored
  if (failed > 0) {
    term.print(
      `${failed} of ${all.length} calls failed, so there is no result. The last eval stays. Run radar check eval again.`,
    );
    return 1;
  }

  const judge = (p: LabeledPosting) => ({ ...p, ...answers.get(p.id)! });
  const judged = items.map(judge);
  const numbers = evalNumbers(judged);
  const record: EvalRecord = {
    ...numbers,
    at: opts.now().toISOString(),
    version: CHECK_VERSION,
    fingerprint: fingerprint(opts.rubric, opts.facts),
    oldest: numbers.oldest.toISOString(),
    newest: numbers.newest.toISOString(),
  };
  await saveEval(db, record);

  evalLines(record).forEach((line) => term.print(line));
  term.print(
    `answers to unsure: agreed ${hard.map(judge).filter(agrees).length} of ${hard.length}`,
  );
  const differ = judged.filter((i) => !agrees(i));
  if (differ.length > 0) term.print('differ:');
  for (const i of differ)
    term.print(
      `  #${i.id} ${cleanField(i.company)} — ${cleanField(i.title)}: you ${i.label}, ${CHECK_SAYS[i.verdict]} (${i.reason})`,
    );
  return 0;
}
