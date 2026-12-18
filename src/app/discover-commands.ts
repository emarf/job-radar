import { existsSync } from 'node:fs';
import type { Command } from 'commander';
import { cleanField } from '../alert/text.ts';
import { loadCompanies } from '../collect/companies.ts';
import { removeDiscovered } from '../collect/discovered.ts';
import type { Db } from '../db.ts';
import { listDiscoveredView } from '../query/discovered-health.ts';

export type DiscoverDeps = {
  now: () => Date;
  openDb: () => Promise<Db & { end(): Promise<unknown> }>;
  // the caller owns the transaction (VIII); tests pass a plain call
  withTransaction: <T>(db: Db, fn: (db: Db) => Promise<T>) => Promise<T>;
  log: (line: string) => void;
  error: (line: string) => void;
  setExitCode: (code: number) => void;
};

// spec 002-more-companies B8, FR-008, FR-012, B10: see contracts/cli.md
export function registerDiscoverCommands(
  program: Command,
  d: DiscoverDeps,
): void {
  const discover = program
    .command('discover')
    .description('list the companies discovery added');

  discover.action(async () => {
    const db = await d.openDb();
    try {
      const view = await listDiscoveredView(db, d.now());
      if (view.length === 0) return d.log('No auto-added companies.');
      for (const v of view)
        d.log(
          // name, board and title come from source text: cleanField (III, FR-008)
          [
            cleanField(v.name),
            `${cleanField(v.ats)}/${cleanField(v.board)}`,
            cleanField(v.source),
            `"${cleanField(v.postTitle)}"`,
            v.postUrl ? cleanField(v.postUrl) : 'no link',
            `ok ${v.okCount}`,
            `${v.daysLeft} days left`,
          ].join('  '),
        );
      const sources = new Set(view.map((v) => v.source));
      if (sources.has('jobicy')) d.log('Jobs via Jobicy (jobicy.com)');
      if (sources.has('wwr')) d.log('Jobs via We Work Remotely');
    } finally {
      await db.end();
    }
  });

  discover
    .command('remove')
    .description('drop an auto-added company for good')
    .argument('<name>', 'company name, case ignored')
    .option('--companies <path>', 'companies file', 'companies.yaml')
    .action(async (name: string, { companies: path }) => {
      if (!existsSync(path)) {
        d.error(`${path} not found.`);
        return d.setExitCode(1);
      }
      const key = name.trim().toLowerCase();
      if (
        loadCompanies(path).some((c) => c.name.trim().toLowerCase() === key)
      ) {
        d.error(
          `${name.trim()} is in companies.yaml. Edit that file to remove it.`,
        );
        return d.setExitCode(1);
      }
      const db = await d.openDb();
      try {
        const result = await d.withTransaction(db, (tx) =>
          removeDiscovered(tx, name, d.now()),
        );
        if (result === 'not-found') {
          d.error(
            `No auto-added company is named "${cleanField(name.trim())}".`,
          );
          return d.setExitCode(1);
        }
        d.log(
          `Removed ${cleanField(name.trim())}. It will not be added again.`,
        );
      } finally {
        await db.end();
      }
    });
}
