import { cleanField } from '../alert/text.ts';
import type { Db } from '../db.ts';
import {
  listEvalItems,
  listLabelCandidates,
  type CheckPosting,
} from '../query/experience.ts';
import { askOne, missingLabels } from './check-eval.ts';
import { DESIGN_DATE } from './check-input.ts';
import { saveOwnerAnswer } from './experience-store.ts';
import type { Label } from './evaluate.ts';
import type { Terminal } from './terminal.ts';

// the link is untrusted text, but the owner opens it, so it is never cut (cleanField cuts at 120)
const UNSAFE_IN_LINK =
  /[\p{Cc}\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069\u061c]/gu;

// spec 005-experience-fit D14, research.md R9: the owner labels fresh postings blind, so only the title,
// company, location and link are shown. The half that has fewer counted labels goes next; a tie takes the
// half that the title rule passed. Each answer is its own transaction, so a stopped session keeps them.
export async function labelSession(
  db: Db,
  term: Terminal,
  opts: {
    now: () => Date;
    // the caller owns the transaction (constitution VIII)
    withTransaction: <T>(db: Db, fn: (db: Db) => Promise<T>) => Promise<T>;
  },
): Promise<void> {
  const counted: { label: Label; roleReason: string | null }[] =
    await listEvalItems(db, DESIGN_DATE);
  const candidates = await listLabelCandidates(db, opts.now());
  const passed = candidates.filter((p) => p.roleReason === null);
  const dropped = candidates.filter((p) => p.roleReason !== null);

  const nextPosting = (): CheckPosting | undefined => {
    const inPassed = counted.filter((l) => l.roleReason === null).length;
    const passedTurn = inPassed <= counted.length - inPassed;
    return passed.length && (passedTurn || !dropped.length)
      ? passed.shift()
      : dropped.shift();
  };

  while (missingLabels(counted)) {
    const posting = nextPosting();
    if (!posting) break;
    const { company, title, location, url } = posting;
    for (const line of [title, company, location]) term.print(cleanField(line));
    term.print(url.replace(UNSAFE_IN_LINK, ' '));
    const reply = await askOne(term, 'Fit? [y / n / s]', ['y', 'n', 's']);
    if (reply === null) break;
    if (reply === 's') continue;
    const label = reply === 'y' ? 'fit' : 'no';
    await opts.withTransaction(db, (tx) =>
      saveOwnerAnswer(tx, posting.id, label, 'check-label', opts.now()),
    );
    counted.push({ label, roleReason: posting.roleReason });
  }

  const fits = counted.filter((l) => l.label === 'fit').length;
  term.print(
    `${counted.length} labels (${fits} fit, ${counted.length - fits} no)`,
  );
  const missing = missingLabels(counted);
  if (missing) term.print(missing);
}
