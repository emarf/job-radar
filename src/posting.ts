import { createHash } from 'node:crypto';
import { decodeHTML } from 'entities';

export type Posting = {
  readonly atsJobId: string;
  readonly title: string;
  readonly location: string;
  readonly remote: boolean | null;
  readonly department: string | null;
  readonly url: string;
  readonly descriptionText: string;
  readonly salaryText: string | null;
  readonly publishedAt: Date | null;
};

export function htmlToText(html: string | null | undefined): string {
  if (!html) return '';
  const noTags = html.replace(/<[^>]+>/g, ' '); // a space, so "<p>a</p><p>b</p>" stays "a b"
  return decodeHTML(noTags).split(/\s+/).filter(Boolean).join(' ');
}

export function contentHash(p: Posting): string {
  const data = [p.title, p.location, p.descriptionText].join('\n');
  return createHash('sha256').update(data).digest('hex');
}
