import { htmlToText, type Posting } from '../posting.ts';
import { getJson } from './http.ts';

export const url = (board: string) =>
  `https://${board}.recruitee.com/api/offers/`;

// Only the fields we need; the API returns more. Checked against test/fixtures/recruitee.json.
export type RecruiteeResponse = { offers: RecruiteeOffer[] };

export type RecruiteeOffer = {
  id: number;
  title: string;
  location: string; // "Amsterdam, Noord-Holland, Netherlands"
  city: string | null;
  country: string | null;
  remote: boolean;
  hybrid: boolean;
  on_site: boolean;
  department: string | null;
  careers_url: string;
  description: string; // HTML
  requirements: string; // HTML, a separate block: join it with description
  published_at: string | null; // "2026-10-07 14:22:19 UTC", not ISO 8601
  salary: {
    min: string | null;
    max: string | null;
    period: string | null;
    currency: string | null;
  };
};

export async function fetchBoard(
  board: string,
  fetchFn: typeof fetch,
): Promise<Posting[]> {
  return parse(await getJson(url(board), fetchFn));
}

export function parse(data: unknown): Posting[] {
  const { offers } = data as RecruiteeResponse;
  return offers.map((offer) => ({
    atsJobId: String(offer.id),
    title: offer.title.trim(),
    location: offer.location ?? '',
    remote: offer.remote ? true : offer.hybrid || offer.on_site ? false : null,
    department: offer.department,
    url: offer.careers_url,
    descriptionText: htmlToText(`${offer.description} ${offer.requirements}`),
    salaryText: toSalary(offer.salary),
    publishedAt: toDate(offer.published_at),
  }));
}

// "2026-10-07 14:22:19 UTC" → "2026-10-07T14:22:19Z", which Date parses everywhere
function toDate(value: string | null): Date | null {
  return value ? new Date(value.replace(' UTC', 'Z').replace(' ', 'T')) : null;
}

function toSalary(s: RecruiteeOffer['salary']): string | null {
  if (!s.min && !s.max) return null;
  const range = [s.min, s.max].filter(Boolean).join('–');
  return [range, s.currency, s.period && `per ${s.period}`]
    .filter(Boolean)
    .join(' ');
}
