# Evidence base: Alex Example

An example of the file the radar reads facts from. Every `### ` entry in the Evidence section is one fact.

## Positioning

Senior frontend engineer for data-heavy B2B products: React and TypeScript, design systems, frontend performance.

## Evidence

### Cut page load time of a reporting dashboard by half

- **Context:** internal analytics product, React and TypeScript.
- **What they did:** profiled the dashboard, split the bundle by route and virtualized the large tables.
- **Outcome:** load time on the main report went from 6 s to 3 s.

### Built a shared component library used by four teams

- **Context:** B2B SaaS company with four product teams and no shared UI.
- **What they did:** designed the components, wrote the docs and a visual regression test suite.
- **Outcome:** four products moved to the library within a year.

### Backend: one course, no production work

- **Context:** every job so far was frontend; Node.js only in a course project.

### Contract notes

- Rate: 20,000 PLN a month on B2B. This entry is here to show that private notes are skipped, not stored.

## Raw notes

### Not a fact

Everything under another `## ` section is ignored when the source names the Evidence section.
