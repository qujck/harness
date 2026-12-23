// The pure part of the nudger: which team agents have been idle long enough, and not waiting on someone
// else, to wake the delivery lead (or, in verification time, the head of testing) for, and whether this idle
// spell has already been nudged about.
//
// An agent runs one turn per prompt and then stops; nothing inside its session restarts it. The
// nudger tells the delivery lead, who decides what each one should do. It never talks to the idle
// agents and it assigns nothing. The owner, 2026-10-02: "I only want you to have a nudger so you
// ensure the team remain active".

export const DEFAULT_THRESHOLD_S = 900
// A team agent idle this long while a shell its Bash tool started still runs is stalled on that shell.
export const SHELL_IDLE_S = 1800
// A team agent on an in-progress ticket whose worktree's HEAD has not moved for this long is stalled.
export const NO_PROGRESS_S = 3600
// A context row older than this says nothing about what the agent is doing now.
export const STALE_S = 120
// At most this many nudges for one stretch of the lead's own idleness (selfNudgeText).
export const MAX_NUDGES = 2
// The roles the nudger reports, by their roster ids, whoever is told. The delivery lead is never
// reported; the head of testing defines what is true rather than working a ticket; assistants are not
// on the team.
export const NUDGE_ROLES: readonly string[] = ['developer', 'tester', 'code-reviewer', 'test-reviewer', 'process-improvement']

// Who the idle-team nudge goes to, from the one word in the `nudge-target` file beside the pause file.
// The owner, 2026-10-31: "I'd like the nudger changed to either be nudging you or Vera or be off. No one
// else." `lead` nudges the delivery lead (development time), `testing` the head of testing (verification
// time), `off` nobody. No file, or an empty one, is `lead`, as before the switch; any other word is no
// target at all, and the delivery lead's status line says so, since a typo that silently picked a mode
// would look exactly like that mode working.
export type NudgeTarget = 'lead' | 'testing' | 'off'

export function parseTarget(text: string | undefined): NudgeTarget | { bad: string } {
  const word = (text ?? '').trim()
  if (word === '') return 'lead'
  return word === 'lead' || word === 'testing' || word === 'off' ? word : { bad: word }
}

// The project's own record of the running day (strength's `scripts/dev-day.sh`, `dev-day.json` beside the log), as far as
// the mod reads it; undefined for a project without one, and for a record it cannot read.
export type OpenDay = { lead: 'lead' | 'testing'; kind: string; startedAt: number; startedBy?: string; morning?: string }

export function openDay(text: string | undefined): OpenDay | undefined {
  let d: { kind?: unknown; started_at?: unknown; started_by?: unknown; morning?: unknown }
  try { d = JSON.parse(text ?? '') ?? {} } catch { return undefined }
  const startedAt = typeof d.started_at === 'string' ? Date.parse(d.started_at) : NaN
  const lead = d.kind === 'development' || d.kind === 'overtime' ? 'lead' : d.kind === 'verification' ? 'testing' : undefined
  if (!lead || Number.isNaN(startedAt)) return undefined
  return { lead, kind: d.kind as string, startedAt, startedBy: typeof d.started_by === 'string' ? d.started_by : undefined, morning: typeof d.morning === 'string' ? d.morning : undefined }
}

// Whom the nudge goes to. On 2026-12-20 the word still said `testing` on a development day, no head of testing was
// running, and an idle team sat from 07:00 to 09:02Z with nobody told (strength #7983). So the running day's lead, as its
// record names it, comes before the word, and a role with no running session is never the target while the other lead
// runs. `off`, or a word that is none of the three, is the owner's and stays.
export function nudgeTarget(word: NudgeTarget | { bad: string }, day: OpenDay | undefined, running: { lead: boolean; testing: boolean }): NudgeTarget | { bad: string } {
  if (word !== 'lead' && word !== 'testing') return word
  const wanted = day?.lead ?? word
  const other = wanted === 'lead' ? 'testing' : 'lead'
  return !running[wanted] && running[other] ? other : wanted
}

// How long after a morning start its lead is still told, so a mod loaded later that day does not announce it.
export const DAY_OPEN_S = 7200
// The name dev-day.sh's 07:00 timer starts a day under.
export const MORNING_START = 'dev-day-morning'

// The morning start starts a lead only when none runs; one already running was told by nobody that its day had opened
// (the same 2026-12-20 morning). Due once for each morning, to the day's lead, when its session is older than the day.
export function dayOpenDue(day: OpenDay | undefined, me: 'lead' | 'testing', sessionStartedAt: number | null | undefined, told: string | undefined, nowMs: number): boolean {
  if (!day?.morning || day.startedBy !== MORNING_START || day.lead !== me || told === day.morning) return false
  if (!sessionStartedAt || sessionStartedAt >= day.startedAt) return false
  return nowMs >= day.startedAt && nowMs - day.startedAt < DAY_OPEN_S * 1000
}

export function dayOpenText(day: OpenDay): string {
  return `[waiting-agents mod, not the owner] The day is open: a ${day.kind} day started at ${new Date(day.startedAt).toISOString().slice(11, 16)}Z, and you were already running. `
    + `As ${TARGET_ROLE[day.lead]}, resume the team now.`
}

// The nudged role as the log and the message say it.
export const TARGET_ROLE: Record<'lead' | 'testing', string> = { lead: 'delivery lead', testing: 'head of testing' }

// One row of the context directory (docs/context-publisher.md), published by each session's status line.
export type ContextRow = { agent?: string; ts?: string; activity?: string; idle_s?: number | null; cwd?: string | null }

export type Idle = { name: string; role: string; ticket: string; idleS: number }

// The idle spells already nudged about (spellOf's), kept while they last.
export type NudgeState = { told: string[] }

// What each agent holds, from `ledger-db.sh agent-tickets` (`holder|id|status|park_kind` rows): its in-progress
// ticket's id, or null when it holds only parked ones. An in-progress ticket waits on its holder; a parked one waits
// on the owner or on someone else. Lines of any other shape (a stale-copy warning) are skipped.
export function ticketsOf(text: string): Map<string, string | null> {
  const held = new Map<string, string | null>()
  for (const line of text.split('\n')) {
    const [holder, id, status] = line.trim().split('|')
    if (!holder || !id) continue
    if (status === 'in_progress' && !held.get(holder)) held.set(holder, id)
    else if (status === 'parked' && !held.has(holder)) held.set(holder, null)
  }
  return held
}

// The value of `KEY=value` in harness.env, which scripts/lib/harness-env.sh sources: an optional
// `export`, quotes around the value and a trailing comment are allowed; an empty value is no value.
export function envFileValue(text: string | undefined, key: string): string | undefined {
  for (const line of (text ?? '').split('\n')) {
    const m = line.match(new RegExp(`^\\s*(?:export\\s+)?${key}=(.*)$`))
    if (!m) continue
    let value = m[1]!.trim()
    const quoted = value.match(/^"([^"]*)"|^'([^']*)'/)
    value = quoted ? (quoted[1] ?? quoted[2] ?? '') : value.replace(/(^|\s+)#.*$/, '').trim()
    return value === '' ? undefined : value
  }
  return undefined
}

// The main checkout a linked worktree belongs to, from the one-line `.git` FILE git leaves in the
// worktree (`gitdir: /path/to/project/.git/worktrees/<name>`); undefined for a main checkout, where
// `.git` is a directory and there is no such text.
export function mainCheckoutOf(gitFile: string | undefined): string | undefined {
  const m = (gitFile ?? '').match(/^\s*gitdir:\s*(.+?)\/\.git\/worktrees\/[^/\s]+\/?\s*$/m)
  return m?.[1]
}

// The project a session belongs to: `HARNESS_PROJECT`, else the main checkout's directory name.
function projectOf(root: string, vars: { HARNESS_PROJECT?: string }, envFile: string | undefined, gitFile?: string): string {
  const checkout = mainCheckoutOf(gitFile) ?? root
  return vars.HARNESS_PROJECT ?? envFileValue(envFile, 'HARNESS_PROJECT') ?? checkout.slice(checkout.lastIndexOf('/') + 1)
}

// The record of the project's running day. By the project's name and never beside the log: `CONTEXT_DIR` set for
// every session on a box (~/.claude/settings.json) puts all projects' logs in one project's directory, and another
// project's lead was told that project's day was open (strength #7983).
export function dayFile(home: string, root: string, vars: { HARNESS_PROJECT?: string }, envFile: string | undefined, gitFile?: string): string {
  return `${home}/.local/state/${projectOf(root, vars, envFile, gitFile)}/dev-day.json`
}

// Where the publisher writes the rows and where the nudger logs, from the same settings the harness
// scripts read: `CONTEXT_DIR`, else `~/.local/state/<HARNESS_PROJECT>/context` with the project
// defaulting to the checkout's directory name. The log sits beside the context directory.
//
// ⚠ The checkout is the MAIN one, not the session's worktree. The delivery lead works in a linked
// worktree named after themself (AGENTS.md rule 0: `../<project>-<you>`), so the session root's
// basename is `acme-carl` while the publisher writes under `acme`. The first version took
// the root's basename, found no rows, and logged "hold: no team agent idle" on every tick, in a log
// directory that did not exist either (review, 2026-10-16). `gitFile` is the text of
// `<root>/.git` when the root is a linked worktree.
export function statePaths(
  home: string,
  root: string,
  vars: { CONTEXT_DIR?: string; HARNESS_PROJECT?: string },
  envFile: string | undefined,
  gitFile?: string,
): { contextDir: string; log: string } {
  const project = projectOf(root, vars, envFile, gitFile)
  const contextDir = vars.CONTEXT_DIR ?? envFileValue(envFile, 'CONTEXT_DIR') ?? `${home}/.local/state/${project}/context`
  return { contextDir, log: `${contextDir.slice(0, contextDir.lastIndexOf('/'))}/lead-nudge.log` }
}

// The freshest row per agent, leaving out rows older than STALE_S.
export function freshRows(rows: readonly ContextRow[], nowMs: number): Map<string, ContextRow & { ageS: number }> {
  const best = new Map<string, ContextRow & { ageS: number }>()
  for (const row of rows) {
    if (!row.agent) continue
    const ts = Date.parse(row.ts ?? '')
    if (Number.isNaN(ts)) continue
    const ageS = (nowMs - ts) / 1000
    if (ageS > STALE_S) continue
    const held = best.get(row.agent)
    if (!held || ageS < held.ageS) best.set(row.agent, { ...row, ageS })
  }
  return best
}

// The role id of agents/roster.json as the message says it: `head-of-testing` reads "head of testing".
export function roleWords(role: string): string {
  return role.replace(/-/g, ' ')
}

// The team agents (name to role) idle for `thresholdS` or more, in roster order, that the lead could set going: one
// on an in-progress ticket, or one holding nothing, which is a routing question. One holding only parked tickets
// waits on someone else and is idle because it should be. `tickets` undefined is a ticket store that could not be
// read: then every idle agent counts, ticket "?".
export function idleAgents(
  team: ReadonlyMap<string, string>,
  rows: ReadonlyMap<string, ContextRow>,
  thresholdS: number,
  tickets?: ReadonlyMap<string, string | null>,
): Idle[] {
  const idle: Idle[] = []
  for (const [name, role] of team) {
    const row = rows.get(name)
    if (row?.activity !== 'idle' || (row.idle_s ?? 0) < thresholdS) continue
    const held = tickets ? tickets.get(name) : '?'
    if (held === null) continue
    const ticket = held ?? 'no ticket'
    idle.push({ name, role, ticket, idleS: Math.floor(row.idle_s ?? 0) })
  }
  return idle
}

// An idle spell: the agent with its ticket, for the target told, the same however long it stays idle. The target is
// part of it, so a spell the head of testing was told about is told again to the delivery lead when the day hands back.
export const spellOf = (i: Idle, target: 'lead' | 'testing'): string => `${target}|${i.name}|${i.ticket}`

export function describe(idle: readonly Idle[]): string {
  return idle.map(i => `${i.name}, ${roleWords(i.role)} (${i.ticket}) idle ${Math.floor(i.idleS / 60)}m`).join('; ')
}

// One nudge per idle spell: the agents idle now that no nudge has named in this spell. `told` keeps only the spells
// still going, so an agent that works and idles again is nudged afresh.
export function decide(idle: readonly Idle[], prev: NudgeState | undefined, target: 'lead' | 'testing'): { fresh: Idle[]; told: string[] } {
  return decideBy(idle, prev, i => spellOf(i, target))
}

// One nudge per spell of any kind, each keyed by `key`: the items no nudge has named, and the told keys still going.
// Idle and stalled spells share one NudgeState, their keys kept apart by spellOf and stallOf.
export function decideBy<T>(items: readonly T[], prev: NudgeState | undefined, key: (t: T) => string): { fresh: T[]; told: string[] } {
  const was = new Set(Array.isArray(prev?.told) ? prev.told : [])
  return { fresh: items.filter(i => !was.has(key(i))), told: items.map(key).filter(k => was.has(k)) }
}

// A stalled team agent: idle with a shell its Bash tool started still running (`shell`), or on an in-progress ticket
// with its worktree's HEAD unmoved, no commit and no checkout, for NO_PROGRESS_S (`quiet`).
export type Stall =
  | { kind: 'shell'; name: string; role: string; ticket: string; idleS: number; shellPid: number; shellS: number }
  | { kind: 'quiet'; name: string; role: string; ticket: string; quietS: number }

// A stalled spell, for the target told: a shell stall lasts while that one shell runs and the agent stays idle; a
// quiet stall lasts while the agent holds the same ticket without progress.
export const stallOf = (s: Stall, target: 'lead' | 'testing'): string =>
  `${target}|${s.name}|${s.kind === 'shell' ? `shell|${s.shellPid}` : `quiet|${s.ticket}`}`

// One process from `ps -eww -o pid=,ppid=,etime=,args=`.
export type Proc = { pid: number; ppid: number; elapsedS: number; args: string }

// ps's `etime`, `[[dd-]hh:]mm:ss`, in seconds; NaN for anything else.
export function elapsedOf(etime: string): number {
  const m = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(etime.trim())
  if (!m) return NaN
  const [, d = '0', h = '0', min = '0', sec = '0'] = m
  return ((Number(d) * 24 + Number(h)) * 60 + Number(min)) * 60 + Number(sec)
}

export function parsePs(stdout: string): Proc[] {
  const procs: Proc[] = []
  for (const line of stdout.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line)
    if (!m) continue
    const elapsedS = elapsedOf(m[3]!)
    if (!Number.isNaN(elapsedS)) procs.push({ pid: Number(m[1]), ppid: Number(m[2]), elapsedS, args: m[4]! })
  }
  return procs
}

// Whether a session whose record says it started at `startedAt` is still the process `ps` shows under its pid: one is
// shown, it is not a dead process nobody has collected yet, and it is not younger than the record by more than a
// minute, which would be another process given the same pid.
export function stillRuns(proc: Proc | undefined, startedAt: number | null | undefined, nowMs: number): boolean {
  if (!proc || proc.args.endsWith('<defunct>')) return false
  return !startedAt || nowMs - proc.elapsedS * 1000 <= startedAt + 60_000
}

// Claude Code's Bash tool runs each command as a direct child of the session's claude process: a shell that first
// sources the session's shell snapshot, `/bin/bash -c source <config dir>/shell-snapshots/snapshot-bash-...`.
export const isToolShell = (args: string): boolean => /^\S*\/(?:ba|z)?sh -c source \S*\/shell-snapshots\/snapshot-\w+-/.test(args)

// The longest-running tool shell under each parent pid.
export function toolShells(procs: readonly Proc[]): Map<number, { pid: number; elapsedS: number }> {
  const oldest = new Map<number, { pid: number; elapsedS: number }>()
  for (const p of procs) {
    if (!isToolShell(p.args)) continue
    const held = oldest.get(p.ppid)
    if (!held || p.elapsedS > held.elapsedS) oldest.set(p.ppid, { pid: p.pid, elapsedS: p.elapsedS })
  }
  return oldest
}

// The team agents, in roster order, idle `idleS` or more while a tool shell of their session (`pids`, name to the
// claude process's pid) still runs: a turn that ended waiting on a background command that never finished. No
// ticket is needed: the shell is the stall. `tickets` only labels it, as in idleAgents.
export function shellStalls(
  team: ReadonlyMap<string, string>,
  rows: ReadonlyMap<string, ContextRow>,
  pids: ReadonlyMap<string, number>,
  shells: ReadonlyMap<number, { pid: number; elapsedS: number }>,
  tickets?: ReadonlyMap<string, string | null>,
  idleS: number = SHELL_IDLE_S,
): Stall[] {
  const stalls: Stall[] = []
  for (const [name, role] of team) {
    const row = rows.get(name)
    const pid = pids.get(name)
    if (row?.activity !== 'idle' || (row.idle_s ?? 0) < idleS || pid === undefined) continue
    const shell = shells.get(pid)
    if (!shell) continue
    const ticket = tickets ? tickets.get(name) ?? 'no ticket' : '?'
    stalls.push({ kind: 'shell', name, role, ticket, idleS: Math.floor(row.idle_s ?? 0), shellPid: shell.pid, shellS: shell.elapsedS })
  }
  return stalls
}

// The team agents, in roster order, on an in-progress ticket (ticketsOf) whose last sign of progress is `quietS` or
// more before `nowMs`. `progressMs` holds, for each agent with a live session in a worktree of its own, when that
// worktree's HEAD last moved; an agent absent from it is not reported, since nothing says it has stalled. Being busy
// is not progress: an agent mid-turn for an hour with nothing committed is reported, as a hung command would be.
export function quietStalls(
  team: ReadonlyMap<string, string>,
  tickets: ReadonlyMap<string, string | null>,
  progressMs: ReadonlyMap<string, number>,
  nowMs: number,
  quietS: number = NO_PROGRESS_S,
): Stall[] {
  const stalls: Stall[] = []
  for (const [name, role] of team) {
    const ticket = tickets.get(name)
    const at = progressMs.get(name)
    if (!ticket || at === undefined) continue
    const s = Math.floor((nowMs - at) / 1000)
    if (s >= quietS) stalls.push({ kind: 'quiet', name, role, ticket, quietS: s })
  }
  return stalls
}

// When a worktree's HEAD last moved (a commit, a checkout, a reset), from `git reflog -1 --date=unix --format=%gd`
// (`HEAD@{1797335670}`), in ms; undefined for anything else.
export function headMovedMs(stdout: string): number | undefined {
  const m = /@\{(\d+)\}/.exec(stdout)
  return m ? Number(m[1]) * 1000 : undefined
}

// Minutes under an hour as `47m`, longer as `1h32m`.
export function span(seconds: number): string {
  const m = Math.floor(seconds / 60)
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`
}

// Why each stall is one, as the prompt says it.
const stallWhy = (s: Stall): string =>
  s.kind === 'shell' ? `idle ${span(s.idleS)} with a background shell running ${span(s.shellS)}` : `no commit for ${span(s.quietS)}`

export function describeStalls(stalls: readonly Stall[]): string {
  return stalls.map(s => `${s.name}, ${roleWords(s.role)} (${s.ticket}) ${stallWhy(s)}`).join('; ')
}

// The idle agents and the stalls, as the log names them.
export function listed(idle: readonly Idle[], stalls: readonly Stall[]): string {
  return [idle.length ? `idle: ${describe(idle)}` : '', stalls.length ? `stalled: ${describeStalls(stalls)}` : ''].filter(Boolean).join('; ')
}

// The prompt itself names the idle agents, and each stalled one with why it is stalled, and nothing more: each role,
// ticket and idle time stays in the log (`describe`, `describeStalls`), since every word here is spent again by the
// nudged session (owner, 2026-10-31: "It's a waste of tokens to nudge everyone when you're keeping them busy"). With nothing to do, the lead ends the turn
// silently: Vera answered both nudges on 2026-11-01 with a paragraph saying nothing had changed (owner: "Only write
// something if it's useful").
export function nudgeText(idle: readonly Idle[], thresholdS: number, target: 'lead' | 'testing' = 'lead', stalls: readonly Stall[] = []): string {
  return '[Automated nudge from the waiting-agents mod, not from the owner; it assigns nothing.] '
    + (idle.length ? `Team agents idle for ${Math.floor(thresholdS / 60)} minutes or more, not waiting on anyone: ${idle.map(i => i.name).join(', ')}. ` : '')
    + (stalls.length ? `Team agents stalled: ${stalls.map(s => `${s.name} (${stallWhy(s)})`).join(', ')}. ` : '')
    + `As ${TARGET_ROLE[target]}, check each one and keep the team active. If nothing needs doing, end your turn without writing anything.`
}

// The lead's own idleness. Every other prompt here answers an event (a team agent idle or waiting, the day over), so a
// lead that ended a turn with nothing running in the background was woken by nothing, and the team sat with it (owner,
// 2026-11-01: "What else ensures the lead and team don't just stop?"). `shell` is a lead waiting on its own background
// work, which wakes it; only `idle` counts, and only while no team agent is at work (one that is will message the
// lead). At most MAX_NUDGES for one stretch: it ends when the lead is seen waiting on a shell or a prompt, or a team
// agent is at work again.
export function selfNudgeText(count: number, idleS: number, target: 'lead' | 'testing' = 'lead'): string {
  return `[Automated nudge ${count} of ${MAX_NUDGES} from the waiting-agents mod, not from the owner; it assigns nothing.] `
    + `You have been idle for ${Math.floor(idleS / 60)} minutes with nothing running in the background. `
    + `As ${TARGET_ROLE[target]}, check whether the team or the day needs you. If nothing needs doing, end your turn without writing anything.`
}

// The development day's trip. agents-day-budget.sh `status` says `day  over` once the day has spent more than its
// share, and the runbook pauses the team then; but the delivery lead heard of it only by asking, and on 2026-11-01 the
// team developed on past 16 of 15 (owner: "We're missing the signal"). So the lead's session asks every minute and,
// the first time a day reads over, queues one prompt and hands the nudger to the head of testing; when the next
// development day opens it hands it back. `day` is the day's start (the first field of the budget's state file),
// so each day trips once, a restart included. The lead hands the shift to the head of testing without asking: the
// owner, the same evening, "I can't approve starting every verification day"; and the shift rule (owner, 2026-10-31)
// has the head of testing run the verification day while the lead is benched. The pause is counted by session
// entries, not replies: three agents paused that evening but answered in their own panes.
// A verification day's 5% share (owner, 2026-11-07) reads `day  on`, past the share too, with a mark on the end. It trips
// nothing, and it is not the next development day, so the head of testing keeps the nudger until one opens.
export type DayTrip = { day: string; switched: boolean }

export type DayVerdict = { alert: boolean; target?: 'lead' | 'testing'; store?: DayTrip }

export function dayVerdict(statusLine: string, day: string | undefined, prev: DayTrip | undefined, target: NudgeTarget | { bad: string }): DayVerdict {
  if (!day) return { alert: false }
  if (statusLine.startsWith('day  over')) {
    if (prev?.day === day) return { alert: false }
    // Only `lead` is moved: `off`, or a word set by hand, is the owner's and stays.
    const move = target === 'lead'
    return { alert: true, target: move ? 'testing' : undefined, store: { day, switched: move } }
  }
  if (statusLine.startsWith('day  on') && !statusLine.endsWith(': verification day, nothing stops at it') && prev?.switched && prev.day !== day && target === 'testing') {
    return { alert: false, target: 'lead', store: { day: prev.day, switched: false } }
  }
  return { alert: false }
}

export function dayTripText(statusLine: string): string {
  return '[Automated alert from the waiting-agents mod, not from the owner.] The development day is over: '
    + `${statusLine.replace(/^day  over: /, '').replace(/: write your durable record and pause$/, '')}. `
    + 'As delivery lead, pause the team now (docs/runbooks/development-and-verification-days.md §3): tell every live agent '
    + 'to write its durable record, pause where it stands and reply to you with SendMessage; count the pause by their '
    + 'session entries (bash scripts/progress.sh list), not by replies; armed PRs stay armed. Then hand the shift to the '
    + 'head of testing without asking the owner (docs/roles/delivery-lead.md, the shift handover): write your session '
    + 'entry and run bash team/agent-spawn.sh head-of-testing --name <Name> --why "verification day". They start the verification day '
    + 'and bench you. The nudger now nudges the head of testing.'
}
