// Rule-based role check on the posting title, before any semantic scoring: embeddings rank "a senior job at a
// company like this" close to the target, so PM, sales or Android roles scored 0.6+ next to frontend ones.
// The candidate is a senior frontend / full-stack engineer (React, TypeScript), an individual contributor.
// shortcut: keyword lists only; extend them when `radar new --all` shows a wrong "role:" verdict.

// Word edges as lookarounds, not \b: \b needs a letter on one side, so it never matches before ".net" or after "c++"
const any = (words: string) => new RegExp(`(?<!\\w)(${words})(?!\\w)`, 'i');

// the candidate's own area: a title with one of these keeps an off-stack word ("Full-Stack Engineer, Python")
const OWN_STACK = any(
  'front[- ]?end|full[- ]?stack|web|react|typescript|javascript|ui|design systems?',
);
const ENGINEERING = any(
  'engineer|engineering|developer|programmer|architect|swe|software',
);
// not an engineering IC job, even when the title says "engineering" ("Engineering Manager", "Sales Engineer")
const NOT_IC = any(
  'manager|director|head|vp|vice president|chief|cto|recruiter|recruiting|talent|designer|analyst|scientist|' +
    'sales|account|marketing|product owner|support|solutions?|success|grc|compliance|finops|consultant|consulting|customer|value|advocate|relations|' +
    'partner|field|forward deployed|demo|people|it|analytics|business systems|gtm|legal|enablement|' +
    'trust (?:&|and) safety|incident',
);
const TOO_JUNIOR = any(
  'junior|intern|internship|graduate|trainee|apprentice|working student|werkstudent',
);
const OFF_STACK = any(
  'android|ios|mobile|machine learning|ml|data|security|embedded|firmware|hardware|devops|sre|' +
    'site reliability|reliability|sysadmin|gameplay|game|audio|research|infrastructure|infra|platform|' +
    'pipelines|observability|distributed systems|cloud|network|qa|test|salesforce|sap|\\.net|java|golang|go|python|' +
    'ruby|php|c\\+\\+|c#|rust|scala|kotlin|elixir|vue|angular|backend|back[- ]end|' +
    'integrations?|content engineer|ci|containers?|performance|storage',
);

// The word that decided ("manager", "not engineering"), or null when the title is a role the candidate does.
export function roleMismatch(title: string): string | null {
  const own = OWN_STACK.test(title);
  const notIc = title.match(NOT_IC);
  if (notIc) return notIc[1].toLowerCase();
  const junior = title.match(TOO_JUNIOR);
  if (junior) return junior[1].toLowerCase();
  if (!own && !ENGINEERING.test(title)) return 'not engineering';
  const off = title.match(OFF_STACK);
  if (off && !own) return off[1].toLowerCase();
  return null;
}
