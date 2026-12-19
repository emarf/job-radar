import type { AppliedRow } from '../collect/applied-types.ts';
import { replaceAppliedRows } from '../collect/applied-store.ts';
import { readApplied } from '../collect/notion-applied.ts';
import { readNotionSettings } from '../collect/notion-settings.ts';
import type { Db } from '../db.ts';
import { readState, writeState, type NotionState } from './state.ts';

export type RefreshDeps = {
  env: Record<string, string | undefined>;
  fetch: typeof fetch;
  now: () => Date;
  folder: string; // state folder
  withTransaction: <T>(db: Db, fn: (db: Db) => Promise<T>) => Promise<T>;
};

export type RefreshResult =
  | { status: 'off' }
  | { status: 'ok'; rows: AppliedRow[] }
  | { status: 'failed' };

// spec 003-applied-filter B6, D10, FR-003, FR-004: read Notion once, keep the copy and the state fresh.
// Never throws: a failed read or store is a state entry and one fixed stderr line, not a failed run.
export async function refreshApplied(
  db: Db,
  deps: RefreshDeps,
): Promise<RefreshResult> {
  const settings = readNotionSettings(deps.env);
  if (!settings.on) return { status: 'off' }; // no request, state untouched
  const save = (
    n: Omit<NotionState, 'lastOkAt' | 'rows'> & Partial<NotionState>,
  ) => {
    const state = readState(deps.folder);
    writeState(deps.folder, {
      ...state,
      notion: {
        lastOkAt: state.notion?.lastOkAt ?? null,
        rows: state.notion?.rows ?? null,
        ...n,
      },
    });
  };
  let reason: NonNullable<NotionState['reason']>;
  let httpStatus: number | undefined;
  try {
    const read = await readApplied(deps.fetch, settings);
    if (read.ok) {
      await deps.withTransaction(db, (tx) =>
        replaceAppliedRows(tx, read.rows, deps.now()),
      );
      try {
        const at = deps.now().toISOString();
        save({ at, result: 'ok', lastOkAt: at, rows: read.rows.length });
      } catch {
        // the state file cannot be written: the rows are stored, the run still uses them
      }
      return { status: 'ok', rows: read.rows };
    }
    ({ reason, httpStatus } = read);
  } catch {
    reason = 'store';
  }
  console.error(`Notion read failed (${reason})`);
  try {
    save({
      at: deps.now().toISOString(),
      result: 'failed',
      reason,
      ...(httpStatus !== undefined && { httpStatus }),
    });
  } catch {
    // the state file cannot be written: the run still goes on
  }
  return { status: 'failed' };
}
