export type Interval = { median: number; worst: number } | null; // seconds; null: no data
export type LagStats = {
  count: number;
  publishedToSeen: Interval;
  seenToAlerted: Interval;
  publishedToAlerted: Interval;
  leftOut: number; // published_at later than first_seen_at
  noPublishedAt: { ats: string; count: number }[];
};

function dur(sec: number): string {
  const m = Math.round(sec / 60);
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${(m / 60).toFixed(1)}h`;
  return `${(m / 1440).toFixed(1)}d`;
}
const row = (label: string, i: Interval) =>
  `${label}: ${i ? `median ${dur(i.median)}, worst ${dur(i.worst)}` : 'no data'}`;

// spec 001-apply-early FR-009, FR-010
export function lagReportText(s: LagStats): string {
  return [
    `Alerted postings: ${s.count}`,
    row('Published → first seen', s.publishedToSeen),
    row('First seen → alerted', s.seenToAlerted),
    row('Published → alerted', s.publishedToAlerted),
    `Left out of the publication intervals (published after first seen): ${s.leftOut}`,
    s.noPublishedAt.length
      ? `Adapters without published_at: ${s.noPublishedAt.map((a) => `${a.ats} (${a.count})`).join(', ')}`
      : 'Adapters without published_at: none',
  ].join('\n');
}
