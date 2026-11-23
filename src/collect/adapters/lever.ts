import { htmlToText, type Posting } from '../posting.ts';
import { getJson } from './http.ts';

export const url = (board: string) =>
  `https://api.lever.co/v0/postings/${board}?mode=json`;

// Only the fields we need; the API returns more. Checked against test/fixtures/lever.json.
export type LeverResponse = LeverPosting[]; // an array at the top level, no wrapper object

export type LeverPosting = {
  id: string; // uuid
  text: string; // the job title
  categories: {
    commitment?: string; // "Full-time", "Internship"
    location?: string;
    team?: string;
    department?: string;
    allLocations?: string[];
  };
  workplaceType?: 'remote' | 'hybrid' | 'on-site' | 'unspecified';
  country?: string; // ISO code, "US"
  hostedUrl: string;
  createdAt: number; // epoch milliseconds
  description: string; // HTML intro
  descriptionPlain: string;
  lists: { text: string; content: string }[]; // sections like "Requirements", content is HTML
  additional?: string; // HTML outro
  salaryRange?: {
    min: number;
    max: number;
    currency: string;
    interval: string;
  };
};

export async function fetchBoard(
  board: string,
  fetchFn: typeof fetch,
): Promise<Posting[]> {
  return parse(await getJson(url(board), fetchFn));
}

export function parse(data: unknown): Posting[] {
  return (data as LeverResponse).map((p) => ({
    atsJobId: p.id,
    title: p.text.trim(),
    location:
      p.categories.allLocations?.join(' / ') ?? p.categories.location ?? '',
    remote: toRemote(p.workplaceType),
    department: p.categories.team ?? p.categories.department ?? null,
    url: p.hostedUrl,
    // the description is split into an intro, titled sections and an outro
    descriptionText: htmlToText(
      [
        p.description,
        ...p.lists.map((l) => `<h3>${l.text}</h3>${l.content}`),
        p.additional ?? '',
      ].join(' '),
    ),
    salaryText: p.salaryRange
      ? `${p.salaryRange.min}–${p.salaryRange.max} ${p.salaryRange.currency} per ${p.salaryRange.interval}`
      : null,
    publishedAt: new Date(p.createdAt),
  }));
}

function toRemote(type: LeverPosting['workplaceType']): boolean | null {
  if (type === 'remote') return true;
  if (type === 'hybrid' || type === 'on-site') return false;
  return null;
}
