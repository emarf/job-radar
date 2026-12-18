import { decodeHTML } from 'entities';
import { getText } from './adapters/http.ts';
import { htmlToText } from './posting.ts';
import { cut, type SourceItem } from './discover-types.ts';

// spec 002-more-companies R3, FR-015. Callers check the switch first: this is never called when WWR is off.
// shortcut: regex parser, nested or unusual XML breaks it; upgrade to an XML parser if WWR changes the format.
const FEED =
  'https://weworkremotely.com/categories/remote-full-stack-programming-jobs.rss';

function field(item: string, name: string): string {
  const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(item);
  const raw = (m?.[1] ?? '').trim();
  const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(raw);
  return cdata ? cdata[1] : decodeHTML(raw);
}

export async function readWwr(fetchFn: typeof fetch): Promise<SourceItem[]> {
  const xml = await getText(FEED, fetchFn);
  const items: SourceItem[] = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const item = m[1];
    const full = field(item, 'title');
    const sep = full.indexOf(': ');
    const guid = field(item, 'guid');
    if (sep < 0 || !guid) continue; // no "Company: " prefix: skipped (R3)
    const link = field(item, 'link');
    const date = field(item, 'pubDate');
    items.push({
      source: 'wwr',
      id: guid,
      company: cut(full.slice(0, sep)),
      title: cut(full.slice(sep + 2)),
      location: field(item, 'region'),
      remote: true,
      // The description is entity-encoded HTML: decode first, then strip tags.
      text: htmlToText(decodeHTML(field(item, 'description'))),
      url: link.startsWith('https://') ? link : null,
      postedAt: date ? new Date(date) : null,
    });
  }
  return items;
}
