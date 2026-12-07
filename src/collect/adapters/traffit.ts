import { htmlToText, type Posting } from '../posting.ts';
import { getJson } from './http.ts';

// The board is the company subdomain, as in {board}.traffit.com/career.
export const url = (board: string) =>
  `https://${board}.traffit.com/public/job_posts/published`;
const PAGE = 100;

// Only the fields we need; the API returns more. Checked against test/fixtures/traffit.json.
// `options` also holds company-defined fields, some of them internal recruiter notes: never read them.
export type TraffitPost = {
  id: number;
  url: string;
  valid_start: string | null; // "2026-11-30 15:41:16", Warsaw time
  options: { remote?: string }; // "1" for a remote job
  advert: {
    name: string; // the job title
    // description, requirements, benefits and company-defined sections, as HTML; "geolocation" is JSON
    values: { field_id: string; value: unknown }[];
    locations: { locality?: string; region1?: string; country?: string }[];
  };
};

// Paged by request headers; a page shorter than PAGE is the last one.
export async function fetchBoard(
  board: string,
  fetchFn: typeof fetch,
): Promise<Posting[]> {
  const posts: TraffitPost[] = [];
  for (let page = 1; ; page++) {
    const batch = (await getJson(url(board), fetchFn, {
      'X-Request-Page-Size': String(PAGE),
      'X-Request-Current-Page': String(page),
    })) as TraffitPost[];
    posts.push(...batch);
    if (batch.length < PAGE) break;
  }
  return parse(posts);
}

export function parse(posts: TraffitPost[]): Posting[] {
  return posts.map((post) => {
    const text = post.advert.values
      .filter(
        (v) => v.field_id !== 'geolocation' && typeof v.value === 'string',
      )
      .map((v) => v.value)
      .join(' ');
    return {
      atsJobId: String(post.id),
      title: post.advert.name.trim(),
      location: post.advert.locations
        .map((l) => [l.locality, l.country].filter(Boolean).join(', '))
        .join('; '),
      remote: post.options.remote === '1' ? true : null,
      department: null,
      url: post.url,
      descriptionText: htmlToText(text),
      salaryText: null,
      // shortcut: read in the machine's time zone, right while the radar runs in Poland; add the Warsaw offset if it runs elsewhere
      publishedAt: post.valid_start
        ? new Date(post.valid_start.replace(' ', 'T'))
        : null,
    };
  });
}
