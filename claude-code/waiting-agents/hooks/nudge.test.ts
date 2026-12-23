import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import { decide, decideBy, describeStalls, elapsedOf, envFileValue, dayFile, dayOpenDue, freshRows, headMovedMs, idleAgents, isToolShell, mainCheckoutOf, nudgeTarget, nudgeText, openDay, parsePs, parseTarget, quietStalls, roleWords, shellStalls, span, spellOf, stallOf, statePaths, stillRuns, ticketsOf, toolShells } from './nudge.ts'
import { parseRoster, peopleFileOf } from './watch.ts'

const ROSTER = JSON.stringify({
  agents: [
    { name: 'Lead', email: 'lead@example.test', role: 'delivery-lead', status: 'active' },
    { name: 'Dev', email: 'dev@example.test', role: 'developer', status: 'active' },
    { name: 'Tess', email: 'tess@example.test', role: 'head-of-testing', status: 'active' },
    { name: 'Tam', email: 'tam@example.test', role: 'tester', status: 'active' },
    { name: 'Gone', email: 'gone@example.test', role: 'developer', status: 'retired' },
  ],
  assistants: [{ name: 'Assistant' }],
})
// The session root is /home/me/dev, so without a HARNESS_PROJECT the project is "dev".
const CONTEXT = '/home/me/.local/state/dev/context'
const LOG = '/home/me/.local/state/dev/lead-nudge.log'
const TARGET = '/home/me/.local/state/dev/nudge-target'
const DAY_STATE = '/home/me/.local/state/dev/agents-day-budget'
const DEV_DAY = '/home/me/.local/state/dev/dev-day.json'
const PAUSE = '/home/me/.local/state/dev/waiting-agents.paused'
const LEAD_WAITING = '/home/me/.local/state/dev/lead-waiting'
const T0 = Date.parse('2026-10-16T12:00:00Z')
const v = (value: unknown) => ({ value }) as never
const stat = (start: string) => `1 (claude) S ${'0 '.repeat(18)}${start} 0 0`

// Each agent's activity and how long it has been idle at T0; its row is always freshly published. `pid` gives it a live
// session of its own; `headAt` puts its row's cwd in a linked worktree whose HEAD last moved then.
type Agent = { activity: string; idleAtT0: number; pid?: number; headAt?: number }
type World = {
  leadSid: string
  leadStatus: string
  /** When the lead's session status last changed; no `statusUpdatedAt` in its record unless said. */
  leadStatusAt?: number
  leadWaitingFor?: string
  /** Every lead-waiting write. */
  told?: string[]
  agents: Record<string, Agent>
  /** The checkout's harness.env, when it has one. */
  envFile?: string
  /** Where the publisher writes and the nudger logs; the defaults follow from HOME and the root. */
  context?: string
  log?: string
  /** The session root; a main checkout unless `gitFile` names the worktree's main checkout. */
  root?: string
  /** The text of `<root>/.git` when the root is a linked worktree (a main checkout's is a directory). */
  gitFile?: string
  /** The context directory has never been created: the publisher never ran, or the path is wrong. */
  contextMissing?: boolean
  /** Every status line shown, in order. */
  status?: string[]
  /** The text of the nudge-target file; undefined is no file. */
  target?: string
  /** Whose session this is, by roster name; the delivery lead's unless said. */
  me?: string
  /** agents-day-budget.sh status's line, and the day's start in its state file; no day open unless said. */
  day?: { status: string; start: string }
  /** The text of dev-day.json; undefined is a project without one. `startedAt` is this session's own start. */
  devDay?: string
  startedAt?: number
  /** The pause file exists. */
  paused?: boolean
  /** Every argv the mod ran, and every nudge-target write. */
  ran?: string[][]
  wrote?: string[]
  /** What `ledger-db.sh agent-tickets` prints; null is a ledger that cannot be read. Dev and Tam hold one each unless said. */
  tickets?: string | null
  /** What `ps` prints; nothing unless said. */
  ps?: string
  /** /proc/self/stat is refused, as Claude Code 2.1.357 does: every record then names a socket that is present, and
   * `ps -p` shows each session's process but these, killed outright. */
  noProc?: boolean
  dead?: number[]
  /** The environment beside HOME, and files by path. */
  vars?: Record<string, string>
  files?: Record<string, string>
}
const SOCKS = '/run/me/cc-socks'

function stage(on: On, w: World, clock: { now: () => number }, sent: string[], log: string[]) {
  const context = w.context ?? CONTEXT
  const logPath = w.log ?? LOG
  const root = w.root ?? '/home/me/dev'
  mock.env(on, { HOME: '/home/me', ...w.vars })
  const pidsOf = () => [1, ...Object.values(w.agents).flatMap(a => a.pid === undefined ? [] : [a.pid])]
  const socket = (pid: number) => w.noProc ? { messagingSocketPath: `${SOCKS}/${pid}.sock` } : {}
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.root', () => v(root))
  on('session.id', () => v(w.leadSid))
  on('ui.log', () => v(undefined))
  on('ui.status', ($, e) => { w.status?.push(e.text ?? ''); return v(undefined) })
  on('fs.list', ($, e) => {
    if (e.path === SOCKS && w.noProc) return v(pidsOf().map(pid => ({ name: `${pid}.sock`, kind: 'file', size: 0, mtimeMs: 0, isLink: false })))
    if (e.path === '/home/me/.claude/sessions') {
      return v(pidsOf().map(pid => ({ name: `${pid}.json`, kind: 'file', size: 1, mtimeMs: 0, isLink: false })))
    }
    if (e.path === context && !w.contextMissing) return v(Object.keys(w.agents).map(a => ({ name: `${a}.json`, kind: 'file', size: 1, mtimeMs: 0, isLink: false })))
    throw new Error(`ENOENT: ${e.path}`)
  })
  on('fs.read', ($, e) => {
    if (e.path.endsWith('/agents/roster.json')) return v(ROSTER)
    if (e.path === `${root}/harness.env`) { if (w.envFile === undefined) throw new Error('ENOENT'); return v(w.envFile) }
    if (e.path === `${root}/.git`) { if (w.gitFile === undefined) throw new Error('EISDIR'); return v(w.gitFile) }
    if (w.files?.[e.path] !== undefined) return v(w.files[e.path])
    if (e.path === '/proc/self/stat') { if (w.noProc) throw new Error('it names this process'); return v(stat('1')) }
    if (e.path === '/proc/1/stat') return v(stat('100'))
    if (e.path === '/home/me/.claude/sessions/1.json') {
      return v(JSON.stringify({ pid: 1, procStart: '100', sessionId: 'lead-sid', name: w.me ?? 'Lead', status: w.leadStatus, updatedAt: 5,
        statusUpdatedAt: w.leadStatusAt, startedAt: w.startedAt, waitingFor: w.leadWaitingFor, tmux: 'acme-lead:@1.%1', ...socket(1) }))
    }
    const other = Object.entries(w.agents).find(([, a]) => a.pid !== undefined && (e.path === `/proc/${a.pid}/stat` || e.path === `/home/me/.claude/sessions/${a.pid}.json`))
    if (other) {
      const [name, a] = other
      return v(e.path.startsWith('/proc/') ? stat('100') : JSON.stringify({ pid: a.pid, procStart: '100', sessionId: `${name}-sid`, name, status: a.activity, updatedAt: 5, ...socket(a.pid!) }))
    }
    const owner = Object.keys(w.agents).find(n => e.path === `/home/me/dev/acme-${n}/.git`)
    if (owner && w.agents[owner]!.headAt !== undefined) return v(`gitdir: /home/me/dev/acme/.git/worktrees/acme-${owner}\n`)
    if (e.path.startsWith(`${context}/`)) {
      const agent = e.path.slice(context.length + 1, -5)
      const a = w.agents[agent]!
      const idle = a.activity === 'idle' ? a.idleAtT0 + (clock.now() - T0) / 1000 : null
      return v(JSON.stringify({ agent, ts: new Date(clock.now() - 5_000).toISOString(), activity: a.activity, idle_s: idle, cwd: `/home/me/dev/acme-${agent}` }))
    }
    if (e.path === logPath) return v(log.join(''))
    if (e.path === TARGET && w.target !== undefined) return v(w.target)
    if (e.path === DEV_DAY && w.devDay !== undefined) return v(w.devDay)
    if (e.path === PAUSE && w.paused) return v('')
    if (e.path === DAY_STATE && w.day) return v(`${w.day.start} 58 15\n`)
    throw new Error('ENOENT')
  })
  on('process.run', ($, e) => {
    if (e.argv.at(-1) === 'agent-tickets') {
      if (w.tickets === null) return v({ exitCode: 3, stdout: '', stderr: 'ledger-db: cannot tell who you are' })
      return v({ exitCode: 0, stdout: w.tickets ?? 'Dev|t-1|in_progress|\nTam|t-2|in_progress|\n', stderr: '' })
    }
    if (e.argv[0] === 'ps' && e.argv.includes('-p')) {
      const shown = e.argv.at(-1)!.split(',').filter(pid => !w.dead?.includes(Number(pid)))
      return v({ exitCode: 0, stdout: shown.map(pid => `${pid} 9 02:00:00 claude\n`).join(''), stderr: '' })
    }
    if (e.argv[0] === 'ps') return v({ exitCode: 0, stdout: w.ps ?? '', stderr: '' })
    if (e.argv[0] === 'git') {
      const at = Object.entries(w.agents).find(([n]) => e.argv[2] === `/home/me/dev/acme-${n}`)?.[1].headAt
      return v(at === undefined ? { exitCode: 128, stdout: '', stderr: 'fatal' } : { exitCode: 0, stdout: `HEAD@{${Math.floor(at / 1000)}}\n`, stderr: '' })
    }
    w.ran?.push([...e.argv])
    return v({ exitCode: w.day ? 0 : 3, stdout: `${w.day?.status ?? 'day  none: no day open'}\n`, stderr: '' })
  })
  on('fs.write', ($, e) => {
    if (e.path === TARGET) { w.target = e.text; w.wrote?.push(e.text); return v(undefined) }
    if (e.path === LEAD_WAITING) { w.told?.push(e.text); return v(undefined) }
    if (e.path !== logPath) throw new Error(`unexpected write to ${e.path}`)
    log.splice(0, log.length, ...e.text.split(/(?<=\n)/))
    return v(undefined)
  })
  on('prompt.submit', ($, e) => { sent.push(e.text); return { text: e.text } as never })
}

const START = { cwd: '/home/me/dev', surface: 'terminal', isInteractive: true } as const
// A delivery lead's checkout as AGENTS.md rule 0 makes it: a linked worktree named after the agent,
// whose `.git` is a file pointing into the main checkout.
const WORKTREE = '/home/me/dev/acme-lead'
const GIT_FILE = 'gitdir: /home/me/dev/acme/.git/worktrees/acme-lead\n'
const world = (): World => ({
  leadSid: 'lead-sid',
  leadStatus: 'idle',
  agents: { Dev: { activity: 'idle', idleAtT0: 1000 }, Tess: { activity: 'working', idleAtT0: 0 }, Tam: { activity: 'working', idleAtT0: 0 }, Lead: { activity: 'idle', idleAtT0: 5000 } },
})
const verdicts = (log: string[]) => log.map(l => l.slice(20).trim())

test('one nudge per idle spell, however long it lasts', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const log: string[] = []
  stage(on, world(), clock, sent, log)
  await $.session.start(START)

  await clock.advance(10_000)
  expect(sent.length).toBe(1)
  expect(sent[0]).toBe('[Automated nudge from the waiting-agents mod, not from the owner; it assigns nothing.] '
    + 'Team agents idle for 15 minutes or more, not waiting on anyone: Dev. As delivery lead, check each one and keep the team active. If nothing needs doing, end your turn without writing anything.')
  expect(verdicts(log)).toEqual(['sent nudge; idle: Dev, developer (t-1) idle 16m'])

  await clock.advance(3_600_000)
  expect(sent.length).toBe(1)
  expect(verdicts(log).at(-1)).toBe('hold: already nudged about each; idle: Dev, developer (t-1) idle 76m')
})

test('a new idle agent is nudged about alone, and the spells told survive a restart through the store', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on, { nudgeState: { told: ['lead|Dev|t-1'] } })
  const sent: string[] = []
  const log: string[] = []
  const w = world()
  stage(on, w, clock, sent, log)
  await $.session.start(START)

  await clock.advance(10_000)
  expect(sent).toEqual([])
  expect(verdicts(log)).toEqual(['hold: already nudged about each; idle: Dev, developer (t-1) idle 16m'])

  w.agents.Tam = { activity: 'idle', idleAtT0: 900 }
  await clock.advance(300_000)
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('not waiting on anyone: Tam.')
  expect(verdicts(log).at(-1)).toBe('sent nudge; idle: Tam, tester (t-2) idle 20m')
})

test('an idle agent holding only parked tickets is not nudged about; one holding nothing is, to be routed', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const log: string[] = []
  const w = world()
  w.tickets = 'Dev|t-1|parked|blocked_on_owner\n'
  stage(on, w, clock, sent, log)
  await $.session.start(START)

  await clock.advance(10_000)
  expect(sent).toEqual([])
  expect(verdicts(log)).toEqual(['hold: no team agent idle for 900s or more and not waiting on anyone'])

  w.agents.Tam = { activity: 'idle', idleAtT0: 2000 }
  await clock.advance(300_000)
  expect(sent.length).toBe(1)
  expect(verdicts(log).at(-1)).toBe('sent nudge; idle: Tam, tester (no ticket) idle 38m')
})

test('a ledger that cannot be read counts every idle agent, and the log says so', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const log: string[] = []
  const w = world()
  w.tickets = null
  stage(on, w, clock, sent, log)
  await $.session.start(START)

  await clock.advance(10_000)
  expect(sent.length).toBe(1)
  expect(verdicts(log)).toEqual(['sent nudge; idle: Dev, developer (?) idle 16m (ticket store unread: every idle agent counts)'])
})

test('nobody idle long enough, or the lead mid-turn, is a logged hold and nothing sent', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const log: string[] = []
  const w = world()
  w.agents.Dev = { activity: 'idle', idleAtT0: 100 }
  stage(on, w, clock, sent, log)
  await $.session.start(START)

  await clock.advance(10_000)
  expect(verdicts(log)).toEqual(['hold: no team agent idle for 900s or more and not waiting on anyone'])

  w.agents.Dev = { activity: 'idle', idleAtT0: 2000 }
  w.leadStatus = 'busy'
  await clock.advance(300_000)
  expect(sent).toEqual([])
  expect(verdicts(log).at(-1)).toContain('hold: delivery lead is mid-turn; idle: Dev')
})

test('an idle head of testing is not nudged: only developers, testers, the code reviewer and process improvement are', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const log: string[] = []
  const w = world()
  w.agents.Dev = { activity: 'working', idleAtT0: 0 }
  w.agents.Tess = { activity: 'idle', idleAtT0: 5000 }
  stage(on, w, clock, sent, log)
  await $.session.start(START)

  await clock.advance(10_000)
  expect(sent).toEqual([])
  expect(verdicts(log)).toEqual(['hold: no team agent idle for 900s or more and not waiting on anyone'])
})

test('a session that is not the delivery lead sends and logs nothing', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const log: string[] = []
  const w = world()
  w.leadSid = 'someone-else'
  stage(on, w, clock, sent, log)
  await $.session.start(START)
  await clock.advance(1_000_000)
  expect(sent).toEqual([])
  expect(log).toEqual([])
})

test('a lead in a linked worktree reads the rows of the main checkout, not of a project named after the worktree', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const log: string[] = []
  const w = world()
  w.root = WORKTREE
  w.gitFile = GIT_FILE
  w.context = '/home/me/.local/state/acme/context'
  w.log = '/home/me/.local/state/acme/lead-nudge.log'
  stage(on, w, clock, sent, log)
  await $.session.start({ ...START, cwd: WORKTREE })

  await clock.advance(10_000)
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('not waiting on anyone: Dev.')
  expect(verdicts(log)).toEqual(['sent nudge; idle: Dev, developer (t-1) idle 16m'])

  expect(mainCheckoutOf(GIT_FILE)).toBe('/home/me/dev/acme')
  expect(mainCheckoutOf(undefined)).toBe(undefined)
  expect(mainCheckoutOf('gitdir: /home/me/dev/acme/.git')).toBe(undefined)
  expect(statePaths('/home/me', WORKTREE, {}, undefined, GIT_FILE).contextDir).toBe('/home/me/.local/state/acme/context')
  expect(statePaths('/home/me', WORKTREE, {}, 'HARNESS_PROJECT=forge\n', GIT_FILE).contextDir).toBe('/home/me/.local/state/forge/context')
  expect(statePaths('/home/me', WORKTREE, {}, undefined, undefined).contextDir).toBe('/home/me/.local/state/acme-lead/context')
})

test('a missing context directory is shown in the status line and logged, never a silent hold', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const log: string[] = []
  const w = world()
  w.contextMissing = true
  w.status = []
  stage(on, w, clock, sent, log)
  await $.session.start(START)

  await clock.advance(10_000)
  expect(w.status.at(-1)).toBe('watching 3, 0 waiting')
  await clock.advance(10_000)
  expect(w.status.at(-1)).toBe(`watching 3, 0 waiting; context dir missing: ${CONTEXT}`)
  expect(sent).toEqual([])
  expect(log).toEqual([])

  w.contextMissing = false
  await clock.advance(300_000)
  expect(sent.length).toBe(1)
  expect(w.status.at(-1)).toBe('watching 3, 0 waiting')
})

test('harness.env names the project, the context directory and the threshold, as the scripts read them', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const log: string[] = []
  const w = world()
  w.envFile = '# settings\nHARNESS_PROJECT=acme   # the ledger name\nLEAD_NUDGE_THRESHOLD_S="600"\n'
  w.context = '/home/me/.local/state/acme/context'
  w.log = '/home/me/.local/state/acme/lead-nudge.log'
  w.agents.Dev = { activity: 'idle', idleAtT0: 700 }
  stage(on, w, clock, sent, log)
  await $.session.start(START)
  await clock.advance(10_000)
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('idle for 10 minutes or more, not waiting on anyone: Dev.')
  expect(verdicts(log)).toEqual(['sent nudge; idle: Dev, developer (t-1) idle 11m'])
})

test('roster roles, settings, row freshness and the bound, unit by unit', async () => {
  expect([...parseRoster(ROSTER).roleOf]).toEqual([['Dev', 'developer'], ['Tess', 'head-of-testing'], ['Tam', 'tester']])
  // qujck/streak#3: a spare (no role) and a disabled subscription are inactive: off the team, still known by address
  const withInactive = JSON.stringify({ agents: [...(JSON.parse(ROSTER).agents), { name: 'Gus', email: 'gus@x', status: 'active' },
    { name: 'Dot', email: 'dot@x', role: 'tester', status: 'active', subscription: 'disabled' }] })
  const r = parseRoster(withInactive)
  expect([...r.team].filter(n => n === 'Gus' || n === 'Dot')).toEqual([])
  expect(r.byEmail.get('gus@x')).toBe('Gus')
  expect(roleWords('head-of-testing')).toBe('head of testing')

  expect(envFileValue('export CONTEXT_DIR="/srv/ctx"\n', 'CONTEXT_DIR')).toBe('/srv/ctx')
  expect(envFileValue('CONTEXT_DIR=   # default\n', 'CONTEXT_DIR')).toBe(undefined)
  expect(envFileValue(undefined, 'CONTEXT_DIR')).toBe(undefined)
  expect(statePaths('/home/me', '/home/me/proj', {}, undefined)).toEqual({ contextDir: '/home/me/.local/state/proj/context', log: '/home/me/.local/state/proj/lead-nudge.log' })
  expect(statePaths('/home/me', '/home/me/proj', { CONTEXT_DIR: '/srv/ctx' }, 'HARNESS_PROJECT=x\n')).toEqual({ contextDir: '/srv/ctx', log: '/srv/lead-nudge.log' })

  const rows = freshRows([
    { agent: 'Dev', ts: new Date(T0 - 30_000).toISOString(), activity: 'working' },
    { agent: 'Dev', ts: new Date(T0 - 5_000).toISOString(), activity: 'idle', idle_s: 999 },
    { agent: 'Tess', ts: new Date(T0 - 121_000).toISOString(), activity: 'idle', idle_s: 999 },
  ], T0)
  expect(rows.get('Dev')?.activity).toBe('idle')
  expect(rows.has('Tess')).toBe(false)

  const dev = { name: 'Dev', role: 'developer', ticket: 't-1', idleS: 960 }
  const tam = { name: 'Tam', role: 'tester', ticket: 't-2', idleS: 960 }
  expect(decide([dev, tam], undefined, 'lead')).toEqual({ fresh: [dev, tam], told: [] })
  expect(decide([dev, tam], { told: ['lead|Dev|t-1', 'lead|Gone|t-9'] }, 'lead')).toEqual({ fresh: [tam], told: ['lead|Dev|t-1'] })
  // The same agent on another ticket is a new spell.
  expect(decide([{ ...dev, ticket: 't-3' }], { told: ['lead|Dev|t-1'] }, 'lead').fresh.length).toBe(1)
  // A store from before spells (`{key, count, lastMs}`) reads as nothing told.
  expect(decide([dev], { key: 'lead\nDev', count: 2, lastMs: T0 } as never, 'lead').fresh).toEqual([dev])
  // A spell the head of testing was told about is told again to the delivery lead when the day hands back.
  expect(spellOf(dev, 'lead')).not.toBe(spellOf(dev, 'testing'))

  // Only an in-progress ticket waits on its holder; other lines (a stale-copy warning) are skipped.
  const held = ticketsOf('ledger-db: ⚠ this copy is behind main\nDev|t-1|in_progress|\nTam|t-2|parked|blocked_on_other\nAsh|t-4|parked|banked\nAsh|t-5|in_progress|\n')
  expect([...held]).toEqual([['Dev', 't-1'], ['Tam', null], ['Ash', 't-5']])
  const team = new Map([['Dev', 'developer'], ['Tam', 'tester'], ['Ash', 'developer'], ['Wren', 'developer']])
  const idleRows = new Map([...team.keys()].map(n => [n, { activity: 'idle', idle_s: 999 }]))
  expect(idleAgents(team, idleRows, 900, held).map(i => `${i.name} ${i.ticket}`)).toEqual(['Dev t-1', 'Ash t-5', 'Wren no ticket'])
  expect(idleAgents(team, idleRows, 900).map(i => i.ticket)).toEqual(['?', '?', '?', '?'])
})

const TOOL_SHELL = "/bin/bash -c source /home/me/.claude/shell-snapshots/snapshot-bash-1797-abc.sh 2>/dev/null || true && eval 'sleep 9999'"

test('an agent idle 30 minutes with a tool shell still running is reported as stalled, once per shell', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const log: string[] = []
  const w = world()
  w.agents.Dev = { activity: 'idle', idleAtT0: 2100, pid: 42 }
  w.ps = `  500    42 01:32:00 ${TOOL_SHELL}\n  501    42    00:05 /usr/bin/node server.js\n`
  stage(on, w, clock, sent, log)
  await $.session.start(START)

  await clock.advance(10_000)
  expect(sent).toEqual(['[Automated nudge from the waiting-agents mod, not from the owner; it assigns nothing.] '
    + 'Team agents idle for 15 minutes or more, not waiting on anyone: Dev. Team agents stalled: Dev (idle 35m with a background shell running 1h32m). '
    + 'As delivery lead, check each one and keep the team active. If nothing needs doing, end your turn without writing anything.'])
  expect(verdicts(log)).toEqual(['sent nudge; idle: Dev, developer (t-1) idle 35m; stalled: Dev, developer (t-1) idle 35m with a background shell running 1h32m'])

  await clock.advance(300_000)
  expect(sent.length).toBe(1)
  expect(verdicts(log).at(-1)).toContain('hold: already nudged about each; idle: Dev')

  // Another shell is another stall.
  w.ps = `  600    42 00:40:00 ${TOOL_SHELL}\n`
  await clock.advance(300_000)
  expect(sent.length).toBe(2)
  expect(sent[1]).toContain('Team agents stalled: Dev (idle 45m with a background shell running 40m).')
  expect(sent[1]).not.toContain('not waiting on anyone')
})

test('an agent on an in-progress ticket whose worktree HEAD has not moved for an hour is reported, busy or not', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const log: string[] = []
  const w = world()
  w.agents.Dev = { activity: 'working', idleAtT0: 0, pid: 42, headAt: T0 - 600_000 }
  w.agents.Tam = { activity: 'working', idleAtT0: 0, pid: 43, headAt: T0 - 7_200_000 }
  stage(on, w, clock, sent, log)
  await $.session.start(START)

  await clock.advance(10_000)
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('Team agents stalled: Tam (no commit for 2h00m). ')
  expect(verdicts(log)).toEqual(['sent nudge; stalled: Tam, tester (t-2) no commit for 2h00m'])

  // A commit is progress: the stall ends, and nothing is said of it.
  w.agents.Tam.headAt = T0 + 200_000
  await clock.advance(300_000)
  expect(sent.length).toBe(1)
  expect(verdicts(log).at(-1)).toBe('hold: no team agent idle for 900s or more and not waiting on anyone')
})

test('no quiet stall without a worktree of its own, a live session, or an in-progress ticket the store can show', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const log: string[] = []
  const w = world()
  w.agents.Dev = { activity: 'working', idleAtT0: 0, pid: 42 }
  w.agents.Tam = { activity: 'working', idleAtT0: 0, headAt: T0 - 7_200_000 }
  stage(on, w, clock, sent, log)
  await $.session.start(START)
  await clock.advance(10_000)
  expect(sent).toEqual([])

  w.agents.Tam = { activity: 'working', idleAtT0: 0, pid: 43, headAt: T0 - 7_200_000 }
  w.tickets = 'Tam|t-2|parked|blocked_on_owner\n'
  await clock.advance(300_000)
  w.tickets = null
  await clock.advance(300_000)
  expect(sent).toEqual([])
})

test('the stall alarm, unit by unit', () => {
  expect(elapsedOf('05:07')).toBe(307)
  expect(elapsedOf('1:02:03')).toBe(3723)
  expect(elapsedOf('2-01:00:00')).toBe(2 * 86400 + 3600)
  expect(Number.isNaN(elapsedOf('ELAPSED'))).toBe(true)

  expect(isToolShell(TOOL_SHELL)).toBe(true)
  expect(isToolShell('/bin/zsh -c source /Users/me/.claude/shell-snapshots/snapshot-zsh-1-x.sh && make')).toBe(true)
  expect(isToolShell('/bin/bash ./run-tests.sh')).toBe(false)
  const procs = parsePs(`  PID  PPID ELAPSED ARGS\n  500    42 01:32:00 ${TOOL_SHELL}\n  501    42    10:00 ${TOOL_SHELL}\n  502    43    00:05 /usr/bin/node x\n`)
  expect(procs.map(p => p.pid)).toEqual([500, 501, 502])
  expect([...toolShells(procs)]).toEqual([[42, { pid: 500, elapsedS: 5520 }]])

  const team = new Map([['Dev', 'developer'], ['Tam', 'tester'], ['Ash', 'developer']])
  const rows = new Map([['Dev', { activity: 'idle', idle_s: 1800 }], ['Tam', { activity: 'idle', idle_s: 1799 }], ['Ash', { activity: 'working' }]])
  const pids = new Map([['Dev', 42], ['Tam', 43], ['Ash', 44]])
  const shells = new Map([[42, { pid: 500, elapsedS: 5520 }], [43, { pid: 501, elapsedS: 60 }], [44, { pid: 502, elapsedS: 60 }]])
  expect(shellStalls(team, rows, pids, shells).map(x => `${x.name} ${x.ticket}`)).toEqual(['Dev ?'])
  expect(shellStalls(team, rows, pids, shells, new Map()).map(x => x.ticket)).toEqual(['no ticket'])

  const held = new Map<string, string | null>([['Dev', 't-1'], ['Tam', null], ['Ash', 't-5']])
  const progress = new Map([['Dev', T0 - 3_600_000], ['Tam', T0 - 9_000_000], ['Ash', T0 - 3_599_000]])
  const quiet = quietStalls(team, held, progress, T0)
  expect(quiet.map(x => x.name)).toEqual(['Dev'])
  expect(describeStalls(quiet)).toBe('Dev, developer (t-1) no commit for 1h00m')
  expect(span(47 * 60 + 59)).toBe('47m')
  expect(span(92 * 60)).toBe('1h32m')
  expect(headMovedMs('HEAD@{1797335670}\n')).toBe(1797335670_000)
  expect(headMovedMs('')).toBe(undefined)

  // Idle and stalled spells share the store, kept apart; a stall told to testing is told again to the lead.
  const [stall] = quiet
  const idle = { name: 'Dev', role: 'developer', ticket: 't-1', idleS: 960 }
  expect(stallOf(stall!, 'lead')).not.toBe(spellOf(idle, 'lead'))
  expect(stallOf(stall!, 'lead')).not.toBe(stallOf(stall!, 'testing'))
  expect(decideBy(quiet, { told: [stallOf(stall!, 'lead')] }, x => stallOf(x, 'lead'))).toEqual({ fresh: [], told: [stallOf(stall!, 'lead')] })
})

test('once the team has been active, the same agents idling again are nudged afresh', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const log: string[] = []
  const w = world()
  stage(on, w, clock, sent, log)
  await $.session.start(START)

  await clock.advance(10_000)
  expect(sent.length).toBe(1)
  await clock.advance(900_000)
  expect(sent.length).toBe(1)

  // Dev works for a while: the nudge covered one idle spell, not the agent for good.
  w.agents.Dev = { activity: 'working', idleAtT0: 0 }
  await clock.advance(300_000)
  expect(verdicts(log).at(-1)).toBe('hold: no team agent idle for 900s or more and not waiting on anyone')

  w.agents.Dev = { activity: 'idle', idleAtT0: 1000 }
  await clock.advance(300_000)
  expect(sent.length).toBe(2)
  expect(sent[1]).toContain('not waiting on anyone: Dev.')
})

test('the switch: testing moves the nudge to the head of testing, off sends none, and a bad word is shown, not obeyed', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const log: string[] = []
  const w = world()
  w.status = []
  w.agents.Tess!.pid = 7   // running: a nudge never goes to a lead with no session
  w.target = 'testing\n'
  stage(on, w, clock, sent, log)
  await $.session.start(START)

  // The delivery lead keeps watching, says where the nudges went, and sends none.
  await clock.advance(10_000)
  expect(sent).toEqual([])
  expect(log).toEqual([])
  expect(w.status.at(-1)).toBe('watching 3, 0 waiting; nudges: testing')

  w.target = 'off'
  await clock.advance(300_000)
  expect(sent).toEqual([])
  expect(w.status.at(-1)).toBe('watching 3, 0 waiting; nudges: off')

  w.target = 'vera'
  await clock.advance(300_000)
  expect(sent).toEqual([])
  expect(log).toEqual([])
  expect(w.status.at(-1)).toBe("watching 3, 0 waiting; nudge target 'vera'?")

  // Back to lead: the next poll nudges, as before the switch existed.
  w.target = 'lead'
  await clock.advance(10_000)
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('As delivery lead')
})

test('in testing time the head of testing is nudged in their own session; out of it their session shows and sends nothing', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const log: string[] = []
  const w = world()
  w.me = 'Tess'
  w.agents.Lead!.pid = 7   // running, so the word decides between the two
  w.status = []
  stage(on, w, clock, sent, log)
  await $.session.start(START)

  // No file is lead: the head of testing's session is not the nudger.
  await clock.advance(1_000_000)
  expect(sent).toEqual([])
  expect(log).toEqual([])
  expect(w.status.every(s => s === '')).toBe(true)

  w.target = 'testing'
  await clock.advance(10_000)
  expect(w.status.at(-1)).toBe('nudging for testing')
  expect(sent).toEqual(['[Automated nudge from the waiting-agents mod, not from the owner; it assigns nothing.] '
    + 'Team agents idle for 15 minutes or more, not waiting on anyone: Dev. As head of testing, check each one and keep the team active. If nothing needs doing, end your turn without writing anything.'])
  expect(verdicts(log)).toEqual(['sent nudge to the head of testing; idle: Dev, developer (t-1) idle 33m'])

  // Mid-turn holds, named for who is nudged.
  w.agents.Tam = { activity: 'idle', idleAtT0: 2000 }
  w.leadStatus = 'busy'
  await clock.advance(300_000)
  expect(sent.length).toBe(1)
  expect(verdicts(log).at(-1)).toContain('hold: head of testing is mid-turn')

  // Off sends none from here either.
  w.leadStatus = 'idle'
  w.target = 'off'
  await clock.advance(300_000)
  expect(sent.length).toBe(1)
})

test('the switch word, unit by unit', async () => {
  expect(parseTarget(undefined)).toBe('lead')
  expect(parseTarget('  \n')).toBe('lead')
  expect(parseTarget('testing\n')).toBe('testing')
  expect(parseTarget('off')).toBe('off')
  expect(parseTarget('Testing')).toEqual({ bad: 'Testing' })
  expect(nudgeText([{ name: 'A', role: 'developer', ticket: 't-1', idleS: 1000 }, { name: 'B', role: 'tester', ticket: 't-2', idleS: 2000 }], 900, 'testing'))
    .toBe('[Automated nudge from the waiting-agents mod, not from the owner; it assigns nothing.] '
      + 'Team agents idle for 15 minutes or more, not waiting on anyone: A, B. As head of testing, check each one and keep the team active. '
      + 'If nothing needs doing, end your turn without writing anything.')
})

const OVER = "day  over: 16% of the day's 15% used (week 74%, from 58% at 06:05): write your durable record and pause"
const ON = "day  on: 3% of the day's 15% used (week 77%, from 74% at 09:00)"

test('a development day that reads over is told to the delivery lead once, and the nudger goes to testing', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const log: string[] = []
  const w: World = { ...world(), agents: {}, day: { status: OVER, start: '1793513125' }, ran: [], wrote: [] }
  stage(on, w, clock, sent, log)
  await $.session.start(START)

  await clock.advance(10_000)
  expect(w.ran![0]!.at(-1)).toBe('status')
  expect(w.ran![0]!.at(-2)!.endsWith('/../../team/agents-day-budget.sh')).toBe(true)
  expect(sent).toEqual([expect.stringContaining('The development day is over: 16% of the day\'s 15% used (week 74%, from 58% at 06:05). As delivery lead, pause the team now')])
  expect(w.wrote).toEqual(['testing\n'])
  expect(verdicts(log)).toContain(`sent day trip: ${OVER}; nudge target testing`)

  await clock.advance(120_000)
  expect(sent.length).toBe(1)
})

test('a trip leaves a nudge target set by hand alone, and a restart does not trip the same day again', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on, { dayTrip: { day: '1793513125', switched: false } })
  const sent: string[] = []
  const w: World = { ...world(), agents: {}, target: 'off', day: { status: OVER, start: '1793513125' }, ran: [], wrote: [] }
  stage(on, w, clock, sent, [])
  await $.session.start(START)
  await clock.advance(10_000)
  expect(sent).toEqual([])
  w.day = { status: OVER, start: '1793600000' }
  await clock.advance(60_000)
  expect(sent.length).toBe(1)
  expect(w.wrote).toEqual([])
})

test('a verification day neither trips, past its share, nor hands the nudger back; the next development day does', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on, { dayTrip: { day: '1793513125', switched: true } })
  const sent: string[] = []
  const log: string[] = []
  const mark = ': verification day, nothing stops at it'
  const w: World = { ...world(), agents: {}, target: 'testing', day: { status: `day  on: 3% of the day's 5% used (week 77%, from 74% at 09:00)${mark}`, start: '1793600000' }, ran: [], wrote: [] }
  stage(on, w, clock, sent, log)
  await $.session.start(START)
  await clock.advance(10_000)
  w.day = { status: `day  on: 6% of the day's 5% used (week 80%, from 74% at 09:00)${mark}`, start: '1793600000' }
  await clock.advance(60_000)
  expect(sent).toEqual([])
  expect(w.wrote).toEqual([])
  w.day = { status: ON, start: '1793700000' }
  await clock.advance(60_000)
  expect(w.wrote).toEqual(['lead\n'])
})

test('the next development day hands the nudger back to the delivery lead', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on, { dayTrip: { day: '1793513125', switched: true } })
  const log: string[] = []
  const w: World = { ...world(), agents: {}, target: 'testing', day: { status: ON, start: '1793600000' }, ran: [], wrote: [] }
  stage(on, w, clock, [], log)
  await $.session.start(START)
  await clock.advance(10_000)
  expect(w.wrote).toEqual(['lead\n'])
  expect(verdicts(log)).toContain('a new development day: nudge target lead')
})

// Nobody at work: no team agent publishes a row (none is up), so no team nudge either, and the lead idle since 20
// minutes before T0.
const quiet = (): World => ({ ...world(), leadStatusAt: T0 - 1_200_000,
  agents: { Tess: { activity: 'working', idleAtT0: 0 }, Lead: { activity: 'idle', idleAtT0: 1200 } } })
const SELF = (n: number, m: number) => `[Automated nudge ${n} of 2 from the waiting-agents mod, not from the owner; it assigns nothing.] `
  + `You have been idle for ${m} minutes with nothing running in the background. As delivery lead, check whether the team or the day needs you. `
  + 'If nothing needs doing, end your turn without writing anything.'

test('a lead idle with nobody at work is nudged itself, twice a threshold apart, until it or the team works again', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const log: string[] = []
  const w = quiet()
  stage(on, w, clock, sent, log)
  await $.session.start(START)

  await clock.advance(10_000)
  expect(sent).toEqual([SELF(1, 20)])
  expect(verdicts(log).at(-1)).toBe('sent self-nudge 1 of 2 to the delivery lead, idle 1210s')
  await clock.advance(600_000)
  expect(sent.length).toBe(1)
  await clock.advance(300_000)
  expect(sent).toEqual([SELF(1, 20), SELF(2, 35)])
  await clock.advance(1_800_000)
  expect(sent.length).toBe(2)
  expect(verdicts(log).at(-1)).toBe('hold: the delivery lead already nudged 2 times while idle')

  // Waiting on its own background work ends the stretch; idle again, it counts afresh.
  w.leadStatus = 'shell'
  await clock.advance(300_000)
  w.leadStatus = 'idle'
  await clock.advance(300_000)
  expect(sent.at(-1)).toBe(SELF(1, 75))
})

test('a lead idle while a team agent works is left alone, and so is a record with no status time', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const w = quiet()
  w.agents.Tam = { activity: 'working', idleAtT0: 0 }
  stage(on, w, clock, sent, [])
  await $.session.start(START)
  await clock.advance(1_000_000)
  expect(sent).toEqual([])

  delete w.agents.Tam
  w.leadStatusAt = undefined
  await clock.advance(1_000_000)
  expect(sent).toEqual([])
})

test("the lead's own wait is written for the roster's assistants after the grace, once, and cleared when it moves on", async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const w = quiet()
  w.told = []
  w.leadStatus = 'waiting'
  w.leadWaitingFor = 'permission prompt'
  w.leadStatusAt = T0
  stage(on, w, clock, sent, [])
  await $.session.start(START)

  await clock.advance(10_000)
  expect(w.told).toEqual([])
  await clock.advance(30_000)
  expect(w.told).toEqual([`${JSON.stringify({ to: ['Assistant'], line: 'Lead waiting: permission prompt (acme-lead:@1.%1)', since: T0 })}\n`])
  await clock.advance(60_000)
  expect(w.told.length).toBe(1)
  w.leadStatus = 'busy'
  await clock.advance(10_000)
  expect(w.told.at(-1)).toBe('')
  expect(sent).toEqual([])
})

test("the assistant's session, outside any checkout, is told each lead wait naming it once, and not mid-turn", async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const sent: string[] = []
  const files: Record<string, string> = {}
  let status = 'busy'
  const wait = (since: number) => JSON.stringify({ to: ['Assistant'], line: 'Lead waiting: permission prompt (acme-lead:@1.%1)', since })
  mock.env(on, { HOME: '/home/me' })
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.root', () => v('/home/me'))
  on('session.id', () => v('me-sid'))
  on('ui.log', () => v(undefined))
  on('ui.status', () => v(undefined))
  on('fs.list', ($, e) => {
    const f = (name: string) => ({ name, kind: 'file', size: 1, mtimeMs: 0, isLink: false })
    if (e.path === '/home/me/.claude/sessions') return v([f('7.json')])
    if (e.path === '/home/me/.local/state') return v([f('acme'), f('other')])
    throw new Error(`ENOENT: ${e.path}`)
  })
  on('fs.read', ($, e) => {
    if (e.path === '/home/me/.claude/sessions/7.json') return v(JSON.stringify({ pid: 7, sessionId: 'me-sid', name: 'Assistant', status }))
    if (e.path in files) return v(files[e.path])
    throw new Error('ENOENT')
  })
  on('prompt.submit', ($, e) => { sent.push(e.text); return { text: e.text } as never })
  await $.session.start({ ...START, cwd: '/home/me' })

  files['/home/me/.local/state/acme/lead-waiting'] = wait(T0)
  files['/home/me/.local/state/other/lead-waiting'] = JSON.stringify({ to: ['Someone'], line: 'X waiting: input (x)', since: T0 })
  await clock.advance(10_000)
  expect(sent).toEqual([])
  status = 'idle'
  await clock.advance(10_000)
  await clock.advance(10_000)
  expect(sent).toEqual(['[waiting-agents mod, not the owner] The acme lead is waiting for input: Lead waiting: permission prompt (acme-lead:@1.%1)'])
  files['/home/me/.local/state/acme/lead-waiting'] = ''
  await clock.advance(10_000)
  files['/home/me/.local/state/acme/lead-waiting'] = wait(T0 + 60_000)
  await clock.advance(10_000)
  expect(sent.length).toBe(2)
})

test('a roster that names its people file is followed to it (strength #7164)', () => {
  expect(peopleFileOf('{"_people_file":"/srv/strength/roster.json","machines":[]}')).toBe('/srv/strength/roster.json')
  expect(peopleFileOf('{"agents":[]}')).toBeUndefined()
  expect(peopleFileOf('{"_people_file":"relative.json"}')).toBeUndefined()
  expect(peopleFileOf('not json')).toBeUndefined()
})

// strength #7983: on 2026-12-20 the 07:00 start opened a day with its lead already running and told nobody, and the
// nudge's word named a head of testing who was not running.
const devDay = (kind: string, at: number, more: object = { started_by: 'dev-day-morning', morning: '2026-10-16' }) =>
  JSON.stringify({ kind, started_at: new Date(at).toISOString().replace('.000Z', 'Z'), gate_exit: 0, ...more })
const NO_TESS = { Dev: { activity: 'idle', idleAtT0: 1000 }, Lead: { activity: 'idle', idleAtT0: 100 } }

test('the word names a head of testing who is not running: the nudge reaches the running delivery lead', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const log: string[] = []
  const w: World = { ...world(), agents: NO_TESS, target: 'testing', devDay: devDay('development', T0 - 9e6, { started_by: 'Lead' }), status: [], wrote: [] }
  stage(on, w, clock, sent, log)
  await $.session.start(START)
  await clock.advance(10_000)
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('As delivery lead, check each one')
  expect(verdicts(log)).toEqual(['sent nudge; idle: Dev, developer (t-1) idle 16m'])
  expect(w.wrote).toEqual([])
})

test("with both leads running, the day's record and not the word says whose session nudges", async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const agents = { ...NO_TESS, Tess: { activity: 'idle', idleAtT0: 100, pid: 7 } }
  const w: World = { ...world(), agents, target: 'lead', devDay: devDay('verification', T0 - 9e6, { started_by: 'Tess' }), status: [] }
  stage(on, w, clock, sent, [])
  await $.session.start(START)
  await clock.advance(10_000)
  expect(sent).toEqual([])
  expect(w.status!.at(-1)).toContain('nudges: testing')
  w.devDay = devDay('development', T0 - 9e6, { started_by: 'Lead' })
  w.target = 'testing'
  await clock.advance(10_000)
  expect(sent.length).toBe(1)
  // off is the owner's, whatever the day says
  w.target = 'off'
  w.agents = { ...agents, Tam: { activity: 'idle', idleAtT0: 2000 } }
  await clock.advance(300_000)
  expect(sent.length).toBe(1)
})

test("the head of testing's session stays silent on a development day whose lead runs, though the word says testing", async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const w: World = { ...world(), me: 'Tess', agents: { Dev: { activity: 'idle', idleAtT0: 1000 }, Lead: { activity: 'idle', idleAtT0: 100, pid: 7 } }, target: 'testing', devDay: devDay('development', T0 - 9e6, { started_by: 'Lead' }) }
  stage(on, w, clock, sent, [])
  await $.session.start(START)
  await clock.advance(600_000)
  expect(sent).toEqual([])
})

test('a morning start with its lead already running tells that lead once, when free and not paused', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const log: string[] = []
  const w: World = { ...world(), agents: {}, startedAt: T0 - 3_600_000, leadStatus: 'busy' }
  stage(on, w, clock, sent, log)
  await $.session.start(START)
  w.devDay = devDay('development', T0)
  await clock.advance(20_000)
  expect(sent).toEqual([])
  w.leadStatus = 'idle'
  w.paused = true
  await clock.advance(20_000)
  expect(sent).toEqual([])
  w.paused = false
  await clock.advance(60_000)
  expect(sent).toEqual(['[waiting-agents mod, not the owner] The day is open: a development day started at 12:00Z, and you were already running. As delivery lead, resume the team now.'])
  expect(verdicts(log)).toContain('told Lead: the development day of 2026-10-16 is open')
})

test('a morning start that opens a verification day tells the running head of testing, not the delivery lead', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const w: World = { ...world(), me: 'Tess', agents: {}, startedAt: T0 - 3_600_000, devDay: devDay('verification', T0) }
  stage(on, w, clock, sent, [])
  await $.session.start(START)
  await clock.advance(30_000)
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('As head of testing, resume the team now')
})

test("the day's record, whom it names and when its lead is told, unit by unit", () => {
  const read = (kind: string) => openDay(devDay(kind, T0))
  expect(read('development')?.lead).toBe('lead')
  expect(read('overtime')?.lead).toBe('lead')
  expect(read('verification')?.lead).toBe('testing')
  for (const bad of [undefined, '', 'null', '{', '{"kind":"development"}', devDay('weekend', T0)]) expect(openDay(bad)).toBe(undefined)

  const both = { lead: true, testing: true }
  expect(nudgeTarget('testing', undefined, both)).toBe('testing')
  expect(nudgeTarget('testing', undefined, { lead: true, testing: false })).toBe('lead')
  expect(nudgeTarget('testing', read('development'), both)).toBe('lead')
  expect(nudgeTarget('lead', read('verification'), both)).toBe('testing')
  expect(nudgeTarget('lead', read('verification'), { lead: true, testing: false })).toBe('lead')
  expect(nudgeTarget('lead', read('development'), { lead: false, testing: false })).toBe('lead')
  expect(nudgeTarget('off', read('development'), both)).toBe('off')
  expect(nudgeTarget({ bad: 'x' }, read('development'), both)).toEqual({ bad: 'x' })

  const day = read('development')
  const due = (o: { me?: 'lead' | 'testing'; since?: number; told?: string; now?: number; d?: typeof day }) =>
    dayOpenDue(o.d ?? day, o.me ?? 'lead', 'since' in o ? o.since : T0 - 1, o.told, o.now ?? T0)
  expect(due({})).toBe(true)
  expect(due({ told: '2026-10-15' })).toBe(true)
  expect(due({ told: '2026-10-16' })).toBe(false)
  expect(due({ me: 'testing' })).toBe(false)
  // The lead this start itself brought up has its own first prompt; a record without a start time says nothing.
  expect(due({ since: T0 })).toBe(false)
  expect(due({ since: undefined })).toBe(false)
  expect(due({ now: T0 - 1, since: T0 - 2 })).toBe(false)
  expect(due({ now: T0 + 7_199_000 })).toBe(true)
  expect(due({ now: T0 + 7_200_000 })).toBe(false)
  // A later start that day carries the morning on record, and is somebody's own act.
  expect(due({ d: openDay(devDay('development', T0, { started_by: 'Lead', morning: '2026-10-16' })) })).toBe(false)
  expect(dayOpenDue(undefined, 'lead', T0 - 1, undefined, T0)).toBe(false)
})

test('a head of testing killed outright, its record and socket left behind, does not take the nudge from the running lead', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const agents = { ...NO_TESS, Tess: { activity: 'idle', idleAtT0: 100, pid: 7 } }
  const w: World = { ...world(), agents, noProc: true, target: 'lead', devDay: devDay('verification', T0 - 9e6, { started_by: 'Tess' }), status: [] }
  stage(on, w, clock, sent, [])
  await $.session.start(START)
  await clock.advance(10_000)
  // control: while she runs, she is the one nudged
  expect(sent).toEqual([])
  expect(w.status!.at(-1)).toContain('nudges: testing')
  w.dead = [7]
  await clock.advance(10_000)
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('As delivery lead, check each one')
})

test('a session runs while ps shows its process: not a defunct one, nor another process given its pid', () => {
  const proc = (o: object = {}) => ({ pid: 7, ppid: 1, elapsedS: 3600, args: 'claude --name Tess', ...o })
  const start = T0 - 3_600_000
  expect(stillRuns(proc(), start, T0)).toBe(true)
  expect(stillRuns(undefined, start, T0)).toBe(false)
  expect(stillRuns(proc({ args: '[claude] <defunct>' }), start, T0)).toBe(false)
  expect(stillRuns(proc({ elapsedS: 3541 }), start, T0)).toBe(true)
  expect(stillRuns(proc({ elapsedS: 3539 }), start, T0)).toBe(false)
  expect(stillRuns(proc({ elapsedS: 5 }), undefined, T0)).toBe(true)
})

test("a lead whose CONTEXT_DIR names another project's directory is told of its own project's day, never of that one's", async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const first = '/home/me/.local/state/first'
  const w: World = {
    ...world(), agents: {}, startedAt: T0 - 3_600_000, vars: { CONTEXT_DIR: `${first}/context` }, context: `${first}/context`,
    log: `${first}/lead-nudge.log`, files: { [`${first}/dev-day.json`]: devDay('development', T0) },
  }
  stage(on, w, clock, sent, [])
  await $.session.start(START)
  await clock.advance(30_000)
  expect(sent).toEqual([])
  w.devDay = devDay('development', T0)
  await clock.advance(10_000)
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('The day is open')
  // The first project's own lead, in a worktree of its checkout, still finds its day.
  expect(dayFile('/home/me', WORKTREE, {}, undefined, GIT_FILE)).toBe('/home/me/.local/state/acme/dev-day.json')
  expect(dayFile('/home/me', WORKTREE, {}, 'HARNESS_PROJECT=first\n', GIT_FILE)).toBe(`${first}/dev-day.json`)
})

test('only a head of testing or a delivery lead who runs counts as one: a running developer stands in for neither', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const dev = { activity: 'idle', idleAtT0: 1000, pid: 7 }
  // A verification day with no head of testing: the delivery lead is nudged.
  const w: World = { ...world(), agents: { Dev: dev, Lead: { activity: 'idle', idleAtT0: 100 } }, target: 'testing', devDay: devDay('verification', T0 - 9e6, { started_by: 'Tess' }) }
  stage(on, w, clock, sent, [])
  await $.session.start(START)
  await clock.advance(10_000)
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('As delivery lead, check each one')
})

test('a development day with no delivery lead running nudges the running head of testing', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const w: World = { ...world(), me: 'Tess', agents: { Dev: { activity: 'idle', idleAtT0: 1000, pid: 7 } }, target: 'lead', devDay: devDay('development', T0 - 9e6, { started_by: 'Lead' }) }
  stage(on, w, clock, sent, [])
  await $.session.start(START)
  await clock.advance(10_000)
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('As head of testing, check each one')
})

test('the day-open prompt waits for a lead at a prompt of its own, and is counted for each lead apart', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  const w: World = { ...world(), agents: NO_TESS, startedAt: T0 - 3_600_000, leadStatus: 'waiting', devDay: devDay('development', T0) }
  stage(on, w, clock, sent, [])
  await $.session.start(START)
  await clock.advance(10_000)
  expect(sent).toEqual([])
  w.leadStatus = 'idle'
  await clock.advance(10_000)
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('As delivery lead, resume the team now')
  // The same morning opened again as a verification day: the head of testing has not been told.
  w.me = 'Tess'
  w.devDay = devDay('verification', T0)
  await clock.advance(10_000)
  expect(sent.filter(t => t.includes('As head of testing, resume the team now')).length).toBe(1)
})

test('the poll that says the day is open sends no nudge beside it, though one is due', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  mock.store(on)
  const sent: string[] = []
  stage(on, { ...world(), agents: NO_TESS, startedAt: T0 - 3_600_000, devDay: devDay('development', T0) }, clock, sent, [])
  await $.session.start(START)
  await clock.advance(10_000)
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('The day is open')
  await clock.advance(10_000)
  expect(sent.length).toBe(2)
  expect(sent[1]).toContain('As delivery lead, check each one')
})
