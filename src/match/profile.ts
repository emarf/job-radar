import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type pg from 'pg';
import { parse } from 'yaml';
import { EMBED_MODEL, embedTexts } from '../enrich/embed.ts';

// Where facts come from: one markdown file, optionally one `## section` of it.
// h3: every `### heading` is a fact; whole: the section is one fact.
export type FactSource = {
  path: string;
  section: string | null;
  split: 'h3' | 'whole';
};

export type Profile = {
  version: string;
  spokenLanguages: string[];
  factSources: FactSource[];
};

export type Fact = { sourceFile: string; heading: string; text: string };

export type SkippedFact = {
  sourceFile: string;
  heading: string;
  marker: string;
};

// Words that mark private notes (pay, contract terms, residence status). A fact containing one is never
// stored. Whole words only: "payments" or "B2B SaaS" in an achievement are not private.
export const PRIVATE_MARKERS = [
  'salary',
  'pay',
  'pln',
  'zus',
  'uop',
  'residence',
  'permit',
  'karta',
];
const PRIVATE = new RegExp(`\\b(${PRIVATE_MARKERS.join('|')})\\b`, 'i');

export function privateMarker(text: string): string | null {
  return PRIVATE.exec(text)?.[1].toLowerCase() ?? null;
}

// profile.yaml is personal (gitignored); see profile.example.yaml. Relative fact paths are read from
// the profile file's folder, and ~ means the home folder.
export function loadProfile(profilePath: string): Profile {
  const data = parse(readFileSync(profilePath, 'utf8'));
  if (typeof data?.version !== 'string' || !data.version)
    throw new Error(`${profilePath}: missing version`);
  if (
    !Array.isArray(data.spokenLanguages) ||
    !data.spokenLanguages.every((l: unknown) => typeof l === 'string')
  )
    throw new Error(
      `${profilePath}: spokenLanguages must be a list of languages`,
    );
  if (!Array.isArray(data.factSources) || data.factSources.length === 0)
    throw new Error(`${profilePath}: factSources must list at least one file`);

  const baseDir = path.dirname(profilePath);
  const factSources = data.factSources.map((s: any, i: number): FactSource => {
    if (typeof s?.path !== 'string')
      throw new Error(`${profilePath}: factSources[${i}] has no path`);
    if (s.split !== 'h3' && s.split !== 'whole')
      throw new Error(
        `${profilePath}: factSources[${i}].split must be h3 or whole`,
      );
    if (s.split === 'whole' && typeof s.section !== 'string')
      throw new Error(
        `${profilePath}: factSources[${i}] with split whole needs a section`,
      );
    const file = s.path.replace(/^~(?=\/)/, homedir());
    return {
      path: path.resolve(baseDir, file),
      section: typeof s.section === 'string' ? s.section : null,
      split: s.split,
    };
  });
  return {
    version: data.version,
    spokenLanguages: data.spokenLanguages,
    factSources,
  };
}

// Reads every source and cuts it into facts; facts with a private marker are returned as skipped instead.
export function loadFacts(profile: Profile): {
  facts: Fact[];
  skipped: SkippedFact[];
} {
  const facts: Fact[] = [];
  const skipped: SkippedFact[] = [];
  for (const source of profile.factSources) {
    const sourceFile = path.basename(source.path);
    for (const fact of splitMarkdown(
      readFileSync(source.path, 'utf8'),
      source,
    )) {
      const marker = privateMarker(`${fact.heading}\n${fact.text}`);
      if (marker) skipped.push({ sourceFile, heading: fact.heading, marker });
      else facts.push({ sourceFile, ...fact });
    }
  }
  return { facts, skipped };
}

export function splitMarkdown(
  markdown: string,
  source: Pick<FactSource, 'section' | 'split'>,
): { heading: string; text: string }[] {
  const body = source.section
    ? sectionBody(markdown, source.section)
    : markdown;
  if (source.split === 'whole')
    return [{ heading: source.section!, text: body.trim() }];

  // Each `### ` line starts a fact; a `## ` or `# ` line ends it (text before the first ### is skipped).
  const out: { heading: string; lines: string[] }[] = [];
  let current: { heading: string; lines: string[] } | null = null;
  for (const line of body.split('\n')) {
    if (line.startsWith('### ')) {
      current = { heading: line.slice(4).trim(), lines: [] };
      out.push(current);
    } else if (/^#{1,2} /.test(line)) {
      current = null;
    } else {
      current?.lines.push(line);
    }
  }
  return out.map((f) => ({
    heading: f.heading,
    text: f.lines.join('\n').trim(),
  }));
}

// The lines under `## name`, up to the next `## ` or `# ` heading.
function sectionBody(markdown: string, name: string): string {
  const lines = markdown.split('\n');
  const start = lines.findIndex((l) => l.trim() === `## ${name}`);
  if (start === -1) throw new Error(`section "## ${name}" not found`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^#{1,2} /.test(l));
  return (end === -1 ? rest : rest.slice(0, end)).join('\n');
}

// Replaces the facts of this profile version with the given ones and stores their vectors.
// shortcut: a rerun gives the facts new ids; scores saved for this version must be recomputed after it.
export async function storeFacts(
  db: pg.Client,
  facts: Fact[],
  version: string,
): Promise<{ id: number; heading: string }[]> {
  await db.query('DELETE FROM profile_facts WHERE version = $1', [version]);
  const vectors = await embedTexts(facts.map((f) => `${f.heading}\n${f.text}`));
  const stored: { id: number; heading: string }[] = [];
  for (const [i, fact] of facts.entries()) {
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO profile_facts (version, source_file, heading, text, embedding, model)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [
        version,
        fact.sourceFile,
        fact.heading,
        fact.text,
        JSON.stringify(vectors[i]),
        EMBED_MODEL,
      ],
    );
    stored.push({ id: rows[0].id, heading: fact.heading });
  }
  return stored;
}
