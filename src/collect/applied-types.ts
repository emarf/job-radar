// spec 003-applied-filter data-model.md: types only.
export type AppliedRow = {
  company: string;
  role: string;
  postingUrl: string;
  status: string | null; // null when empty (D9)
  appliedOn: string | null; // 'YYYY-MM-DD'
};

export type AppliedPosting = {
  company: string; // companies.name
  title: string;
  ats: string; // companies.ats
  board: string; // companies.board
  atsJobId: string; // postings.ats_job_id
};

export type AppliedMatch =
  | { kind: 'none' }
  | { kind: 'hide' } // a row with status "In progress" matches (D5, D8)
  | { kind: 'note'; status: string | null; appliedOn: string | null };
