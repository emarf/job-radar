import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeXML } from 'entities';
import type { LockInfo, RunState } from './state.ts';
import { STUCK_AFTER_MS } from './state.ts';
import type { NotionSettings } from '../collect/notion-settings.ts';
import type { AutoCount } from '../match/auto-state.ts';

export const LABEL = 'com.job-radar.run';

export type PlistInput = {
  execPath: string;
  workingDirectory: string;
  logDir: string;
};
export type Launchctl = (args: string[]) => Promise<void>;
export type AgentEnv = { agentDir: string; uid: number; launchctl: Launchctl };

const s = (v: string) => `<string>${encodeXML(v)}</string>`;

// spec 001-apply-early D15, R6: calendar interval only; no RunAtLoad, no StartInterval, no secret
export function agentPlist(i: PlistInput): string {
  const args = [
    i.execPath,
    '--env-file-if-exists=.env',
    'src/app/cli.ts',
    'schedule',
    'run',
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  ${s(LABEL)}
  <key>ProgramArguments</key>
  <array>
${args.map((a) => `    ${s(a)}`).join('\n')}
  </array>
  <key>WorkingDirectory</key>
  ${s(i.workingDirectory)}
  <key>StartCalendarInterval</key>
  <dict>
    <key>Minute</key>
    <integer>0</integer>
  </dict>
  <key>StandardOutPath</key>
  ${s(join(i.logDir, 'run.log'))}
  <key>StandardErrorPath</key>
  ${s(join(i.logDir, 'run.log'))}
</dict>
</plist>
`;
}

export const plistPath = (agentDir: string) => join(agentDir, `${LABEL}.plist`);

// spec 001-apply-early B1: bootout first (error ignored), so a second `on` leaves one agent
export async function scheduleOn(
  input: PlistInput,
  env: AgentEnv,
): Promise<void> {
  mkdirSync(env.agentDir, { recursive: true });
  mkdirSync(input.logDir, { recursive: true });
  const file = plistPath(env.agentDir);
  writeFileSync(file, agentPlist(input));
  await env.launchctl(['bootout', `gui/${env.uid}/${LABEL}`]).catch(() => {});
  await env.launchctl(['bootstrap', `gui/${env.uid}`, file]);
}

export async function scheduleOff(env: AgentEnv): Promise<void> {
  await env.launchctl(['bootout', `gui/${env.uid}/${LABEL}`]).catch(() => {});
  rmSync(plistPath(env.agentDir), { force: true });
}

const ymdhm = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

const hhmm = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export type StatusInput = {
  on: boolean;
  state: RunState;
  telegramMissing: string[]; // names of missing values; empty means Telegram on
  lock: LockInfo | null; // live holder only
  now: Date;
  notion: NotionSettings;
  hourlySummary: boolean; // summaryOn(env), passed by the command
  autoCheck?: { count: AutoCount | null }; // spec 006-auto-check D9: absent means the switch is off
};

export function statusText(i: StatusInput): string {
  const { state } = i;
  const out = [`Schedule: ${i.on ? 'on' : 'off'}`];
  out.push(autoCheckLine(i.autoCheck));
  if (state.lastRunStartedAt) {
    const err = state.lastError ? `: ${state.lastError}` : '';
    out.push(
      `Last run: ${ymdhm(state.lastRunStartedAt)}, ${state.lastResult ?? 'unknown'}${err}`,
    );
  } else out.push('Last run: none');
  for (const ch of ['mac', 'telegram'] as const) {
    const d = state.delivery?.[ch];
    if (d?.error) out.push(`Delivery error (${ch}): ${d.error}`);
  }
  out.push(
    i.telegramMissing.length
      ? `Telegram off (missing ${i.telegramMissing.join(', ')})`
      : 'Telegram on',
  );
  if (i.lock) {
    const stuck =
      i.now.getTime() - Date.parse(i.lock.startedAt) > STUCK_AFTER_MS;
    out.push(
      stuck
        ? `Run stuck since ${hhmm(i.lock.startedAt)}`
        : `Run in progress since ${hhmm(i.lock.startedAt)}`,
    );
  }
  out.push(notionLine(i.notion, state.notion));
  // spec 004-hourly-summary FR-008: fixed text and a time only, no error text
  out.push(
    !i.hourlySummary
      ? 'Hourly summary: off'
      : state.reportWindowEnd
        ? `Hourly summary: on, last report ${ymdhm(state.reportWindowEnd)}`
        : 'Hourly summary: on, no report yet',
  );
  out.push(...discoveryLines(state.discovery));
  return out.join('\n');
}

// spec 006-auto-check D9: with no usable count file, no run stores a state, so the status says it
function autoCheckLine(auto: StatusInput['autoCheck']): string {
  if (!auto) return 'Automatic check: off';
  if (!auto.count)
    return 'Automatic check: on, blocked, run radar check auto on again';
  const { last } = auto.count;
  return last
    ? `Automatic check: on, ${last.state}, ${ymdhm(last.at)}`
    : 'Automatic check: on, no run yet';
}

// spec 002-more-companies FR-015, contracts/cli.md: fixed text, no error text
const SOURCE_NAMES = [
  ['target', 'target list'],
  ['hn', 'HN'],
  ['jobicy', 'Jobicy'],
  ['wwr', 'WWR'],
] as const;
function discoveryLines(d: RunState['discovery']): string[] {
  if (!d) return ['Discovery: not run yet'];
  const failed = d.stepFailed ? [`Discovery: failed on ${d.stepFailed}`] : [];
  return failed.concat(
    SOURCE_NAMES.flatMap(([key, label]) => {
      const r = d.sources?.[key];
      if (!r) return [];
      const head = `Discovery ${label}: `;
      if (r.result === 'off' || r.result === 'missing')
        return [head + r.result];
      const what =
        r.result === 'failed'
          ? `failed ${r.failedDays} day${r.failedDays === 1 ? '' : 's'} in a row`
          : r.result;
      const progress =
        r.total === undefined ? '' : `, ${r.tried} of ${r.total} names tried`;
      return [`${head}${what}${progress}, ${ymdhm(r.at)}`];
    }),
  );
}

// spec 003-applied-filter FR-005, contracts/cli.md: fixed text and times only, no reason code
function notionLine(s: NotionSettings, n: RunState['notion']): string {
  if (!s.on)
    return s.missing.length === 1
      ? `Notion: off (missing ${s.missing[0]})`
      : 'Notion: off';
  if (!n) return 'Notion: not read yet';
  if (n.result === 'ok')
    return `Notion: ok, ${n.rows ?? 0} rows, ${ymdhm(n.at)}`;
  return `Notion: failed at ${ymdhm(n.at)}, last ok ${n.lastOkAt ? ymdhm(n.lastOkAt) : 'never'}`;
}
