import { decodeHTML } from 'entities';
import { htmlToText, type Posting } from '../posting.ts';
import { getText } from './http.ts';

// The board is the subdomain of {board}.jobs.personio.de. language=en gives the English text of postings that
// have one and an empty description for the rest; the plain feed gives each posting in its own language.
export const url = (board: string, english: boolean) =>
  `https://${board}.jobs.personio.de/xml${english ? '?language=en' : ''}`;

// The feed is flat XML: <workzag-jobs><position>…</position>…</workzag-jobs>. Checked against
// test/fixtures/personio.xml. shortcut: read with regexes, not an XML parser, because the feed has no
// nesting beyond jobDescriptions; switch to a parser if Personio changes the format.
const all = (xml: string, tag: string) =>
  [...xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map(
    (m) => m[1],
  );
const one = (xml: string, tag: string) => all(xml, tag).at(0);
const plain = (value: string | undefined) =>
  value === undefined ? null : decodeHTML(value).trim() || null;
const cdata = (value: string) =>
  value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');

export async function fetchBoard(
  board: string,
  fetchFn: typeof fetch,
): Promise<Posting[]> {
  const [english, own] = await Promise.all([
    getText(url(board, true), fetchFn),
    getText(url(board, false), fetchFn),
  ]);
  const fallback = new Map(
    parse(own, board).map((p) => [p.atsJobId, p.descriptionText]),
  );
  return parse(english, board).map((p) => ({
    ...p,
    descriptionText: p.descriptionText || (fallback.get(p.atsJobId) ?? ''),
  }));
}

export function parse(xml: string, board: string): Posting[] {
  return all(xml, 'position').map((position) => {
    // the description sections have <name> tags too: read the position's own fields without them
    const sections = one(position, 'jobDescriptions') ?? '';
    const head = position.replace(sections, '');
    const id = plain(one(head, 'id')) ?? '';
    const offices = all(head, 'office').map(plain).filter(Boolean);
    const createdAt = plain(one(head, 'createdAt'));
    return {
      atsJobId: id,
      title: plain(one(head, 'name')) ?? '',
      location: [...new Set(offices)].join('; '),
      remote: null, // the feed has no remote flag; the location rules read the text
      department: plain(one(head, 'department')),
      url: `https://${board}.jobs.personio.de/job/${id}`,
      descriptionText: htmlToText(
        all(sections, 'jobDescription')
          .map((s) => `${one(s, 'name') ?? ''} ${cdata(one(s, 'value') ?? '')}`)
          .join(' '),
      ),
      salaryText: null,
      publishedAt: createdAt ? new Date(createdAt) : null,
    };
  });
}
