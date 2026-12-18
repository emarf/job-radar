import { getJson } from './adapters/http.ts';
import { htmlToText } from './posting.ts';
import { cut, type SourceItem } from './discover-types.ts';

// spec 002-more-companies R1, B1, B2: Algolia HN Search, top-level comments of the current month thread.
const API = 'https://hn.algolia.com/api/v1/search_by_date';
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const MAX_PAGES = 5;

type Hit = Record<string, unknown>;
const hitsOf = (data: unknown): Hit[] => {
  const hits = (data as { hits?: unknown })?.hits;
  if (!Array.isArray(hits)) throw new Error('HN: unexpected answer');
  return hits as Hit[];
};

export type HnResult =
  { status: 'none' } | { status: 'ok'; items: SourceItem[] };

export async function readHn(
  fetchFn: typeof fetch,
  now: Date,
): Promise<HnResult> {
  const wanted = `Who is hiring? (${MONTHS[now.getMonth()]} ${now.getFullYear()})`;
  const threadUrl = `${API}?tags=story,author_whoishiring&query=${encodeURIComponent('Ask HN: Who is hiring')}&hitsPerPage=10`;
  const thread = hitsOf(await getJson(threadUrl, fetchFn)).find(
    (h) => typeof h.title === 'string' && h.title.includes(wanted),
  );
  if (!thread) return { status: 'none' };
  const storyId = String(thread.objectID);

  const items: SourceItem[] = [];
  let pages = 1;
  for (let page = 0; page < Math.min(pages, MAX_PAGES); page++) {
    const data = await getJson(
      `${API}?tags=comment,story_${storyId}&hitsPerPage=1000&page=${page}`,
      fetchFn,
    );
    pages = Number((data as { nbPages?: unknown }).nbPages) || 1;
    for (const h of hitsOf(data)) {
      if (String(h.parent_id) !== storyId) continue; // a reply, not a post
      const html = typeof h.comment_text === 'string' ? h.comment_text : '';
      // The first line ends at the first paragraph break or newline.
      const first = htmlToText(html.split(/<p>|\n/i)[0]);
      const sep = first.indexOf('|');
      if (sep < 0) continue; // no first-line separator: not a post
      const rest = first.slice(sep + 1).trim();
      const company = first.slice(0, sep).trim();
      if (!company || !rest) continue;
      // `author` is never read (FR-007).
      items.push({
        source: 'hn',
        id: String(h.objectID),
        company: cut(company),
        title: cut(rest),
        location: rest,
        remote: null,
        text: htmlToText(html),
        url: `https://news.ycombinator.com/item?id=${String(h.objectID)}`,
        postedAt:
          typeof h.created_at === 'string' ? new Date(h.created_at) : null,
      });
    }
  }
  return { status: 'ok', items };
}
