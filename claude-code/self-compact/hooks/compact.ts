// The pure part of self-compact: where the request and config files live, when a nudge is due, what
// the guard says, and what a request file means. Nothing here touches the engine; register.ts does
// the reading and acting.

// With no COMPACT_AFTER configured, a nudge is due once this fraction of the room remains, or less.
export const NUDGE_AT_REMAINING = 0.20

// The room an agent needs between the nudge and the hard point to finish and save: the guard
// speaks when COMPACT_AFTER plus this would pass where the session actually auto-compacts
// (owner, 2026-10-16: 40k).
export const MIN_FINISH_ROOM = 40_000

// Auto-compact does not fire at the window: it fires this many tokens short of it. Measured on
// 2026-10-16 from compact_boundary entries (compactMetadata.preTokens) in every agent
// transcript on a 300k window: 266.7k–269.3k, so ~33k early; on 250k that is ~217k (confirmed at
// 217,132 the same morning). Used only when the engine's breakdown is not available: with it,
// `hardAt` carries the session's own buffer, read live.
export const AUTO_COMPACT_RESERVE = 33_000

// The last resort: a turn that ends with less than this left before the hard point, and with no request
// from the agent, is compacted by the mod itself. Auto-compact fires only when a turn's input crosses the
// hard point, so an agent that stops short of it to wait (for work, a message, the owner) never reaches it
// and never compacts, and an agent that will not start a review it cannot finish in the room left then
// waits for ever. The test reviewer sat 10 hours on that with 4k left (owner, 2026-12-02, harness#512).
// The mod's own compact call is the engine's, not a command, so no permission check can refuse it.
export const LAST_RESORT_ROOM = 10_000

export type Window = {
  /** Input tokens the last response was answered over. */
  tokens: number
  /** The compaction window: `autoCompactWindow` from the merged settings, else the model's window. */
  compactWindow: number
  /**
   * Where THIS session actually auto-compacts, from the engine's breakdown: its settled window
   * (`rawMaxTokens`, which /autocompact or the env may have set, not the settings file) less its
   * buffer row. Absent when the breakdown is not available.
   */
  hardAt?: number
  /** How the session's window was settled, as the breakdown names it (`settings`, `env`, …). */
  hardSource?: string
  /** The soft point: COMPACT_AFTER for this agent, from the config file. Absent = the 20% rule. */
  compactAfter?: number
}

// Where auto-compact fires with no live figure: the settings window less the measured reserve.
export function effectiveWindow(w: Window): number {
  return Math.max(0, w.compactWindow - AUTO_COMPACT_RESERVE)
}

// The hard point: the session's own, when the engine gave it, else the estimate.
export function hardPoint(w: Window): number {
  return w.hardAt !== undefined && w.hardAt > 0 ? w.hardAt : effectiveWindow(w)
}

// The fraction of the room (up to the hard point) still free, 0..1; no room is read as full.
export function remainingFraction(w: Window): number {
  const hard = hardPoint(w)
  if (hard <= 0) return 0
  return Math.max(0, Math.min(1, (hard - w.tokens) / hard))
}

// The compaction window: the merged settings' `autoCompactWindow` when it is a positive number,
// else the model's own window.
export function compactWindowOf(settings: unknown, modelWindow: number): number {
  const v = (settings as { autoCompactWindow?: unknown } | null | undefined)?.autoCompactWindow
  return typeof v === 'number' && v > 0 ? v : modelWindow
}

// Where this session actually auto-compacts, from `$.session.usage({ breakdown })`'s context
// breakdown: the settled window less every `buffer` row. Undefined without a breakdown.
export function hardAtOf(breakdown: unknown): { hardAt: number; source: string } | undefined {
  const b = breakdown as { rawMaxTokens?: unknown; autocompactSource?: unknown; categories?: unknown } | null | undefined
  if (!b || typeof b.rawMaxTokens !== 'number' || b.rawMaxTokens <= 0) return undefined
  const rows = Array.isArray(b.categories) ? b.categories as { kind?: unknown; tokens?: unknown }[] : []
  const buffer = rows.filter(r => r.kind === 'buffer').reduce((n, r) => n + (typeof r.tokens === 'number' ? r.tokens : 0), 0)
  return { hardAt: Math.max(0, b.rawMaxTokens - buffer), source: typeof b.autocompactSource === 'string' ? b.autocompactSource : 'unknown' }
}

type Env = { XDG_STATE_HOME?: string; XDG_CONFIG_HOME?: string; HOME?: string }

// The request file of ONE session: the only file this mod ever reads for a request, and the path
// the nudge tells the agent to write. `<state>/self-compact/<session id>.json`, where state is
// `$XDG_STATE_HOME` or `$HOME/.local/state`. No other session's id is ever put in this path.
export function requestPath(sessionId: string, env: Env): string {
  const state = env.XDG_STATE_HOME || (env.HOME ? `${env.HOME}/.local/state` : undefined)
  if (!state) throw new Error('neither XDG_STATE_HOME nor HOME is set, so the request path cannot be built')
  if (!/^[A-Za-z0-9_-]+$/.test(sessionId)) throw new Error(`session id ${JSON.stringify(sessionId)} is not a plain token`)
  return `${state}/self-compact/${sessionId}.json`
}

// The COMPACT_AFTER file, one per box, read at every turn end so a change needs no restart:
// `<config>/self-compact/compact-after.json`, config being `$XDG_CONFIG_HOME` or `$HOME/.config`.
export function configPath(env: Env): string | undefined {
  const config = env.XDG_CONFIG_HOME || (env.HOME ? `${env.HOME}/.config` : undefined)
  return config ? `${config}/self-compact/compact-after.json` : undefined
}

// The config file's content: `{ "default": <tokens>, "agents": { "<Name>": <tokens> } }`, both
// parts optional. The agent's own entry wins over the default; a file naming neither for this
// agent yields no soft point and the 20% rule applies. Anything malformed is refused with the
// reason, so a garbled file changes nothing.
export function parseCompactAfter(text: string, agentName: string | undefined): { compactAfter: number | undefined } | { refuse: string } {
  let doc: unknown
  try { doc = JSON.parse(text) } catch { return { refuse: 'the COMPACT_AFTER file is not JSON' } }
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return { refuse: 'the COMPACT_AFTER file is not a JSON object' }
  const d = doc as { default?: unknown; agents?: unknown }
  const positive = (v: unknown, what: string): number | undefined | { refuse: string } => {
    if (v === undefined) return undefined
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return { refuse: `${what} is not a positive number` }
    return v
  }
  if (d.agents !== undefined && (d.agents === null || typeof d.agents !== 'object' || Array.isArray(d.agents))) return { refuse: '"agents" is not an object' }
  const agents = (d.agents ?? {}) as Record<string, unknown>
  const own = agentName !== undefined ? positive(agents[agentName], `"agents"."${agentName}"`) : undefined
  if (typeof own === 'object') return own
  const dflt = positive(d.default, '"default"')
  if (typeof dflt === 'object') return dflt
  return { compactAfter: own ?? dflt }
}

export type Request = { instructions?: string, waiting?: true }

// A request file's content: `{ "instructions": "...", "waiting": true }`, either key optional; anything
// else is refused with the reason, so a garbled file compacts nothing. `waiting` marks an agent with
// nothing in hand: its compaction is followed by no prompt, and its next wake (the queue, a message, the
// owner) starts its next turn.
export function parseRequest(text: string): { request: Request } | { refuse: string } {
  let doc: unknown
  try { doc = JSON.parse(text) } catch { return { refuse: 'the request file is not JSON' } }
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return { refuse: 'the request file is not a JSON object' }
  const i = (doc as { instructions?: unknown }).instructions
  if (i !== undefined && typeof i !== 'string') return { refuse: '"instructions" is not a string' }
  const wt = (doc as { waiting?: unknown }).waiting
  if (wt !== undefined && typeof wt !== 'boolean') return { refuse: '"waiting" is not true or false' }
  return { request: { ...(i === undefined ? {} : { instructions: i }), ...(wt ? { waiting: true as const } : {}) } }
}

// The soft point: COMPACT_AFTER when configured, else where 20% of the room remains.
export function softPoint(w: Window): number {
  return w.compactAfter ?? Math.ceil(hardPoint(w) * (1 - NUDGE_AT_REMAINING))
}

// Whether a nudge is due: the count is at or past the soft point, and no nudge has gone out since
// the count was last under it (one nudge per fill; a compaction drops the count and re-arms it).
export function nudgeDue(w: Window, nudgedAtTokens: number | undefined): boolean {
  if (w.tokens < softPoint(w)) return false
  return nudgedAtTokens === undefined || w.tokens < nudgedAtTokens
}

const n = (x: number) => Math.round(x).toLocaleString('en-GB')

// Whether the last resort is due: under LAST_RESORT_ROOM left before the hard point, once per fill (a
// compaction drops the count and re-arms it, as for the nudge).
export function lastResortDue(w: Window, doneAtTokens: number | undefined): boolean {
  if (hardPoint(w) - w.tokens >= LAST_RESORT_ROOM) return false
  return doneAtTokens === undefined || w.tokens < doneAtTokens
}

// What the summary must keep when the mod compacts on its own: the agent wrote no instructions, so these
// point the summary back at its durable record, as the nudge asks the agent's own instructions to.
export const LAST_RESORT_INSTRUCTIONS = [
  'Keep who this agent is and its role, the ticket or review it holds and where that stands, anything it was',
  'waiting for and from whom, where its durable record is (the ticket\'s row notes, its latest session entry),',
  'and the very next action standing in it.',
].join(' ')

// The prompt queued after the mod's own compaction. Like the one after a request, it starts the turn that
// reads the record: a compaction is not a turn, and the agent's next action may be the work it was holding
// back for want of room.
export function lastResortText(w: Window, pronouns = ''): string {
  const text = [
    `[self-compact mod, not the owner] Compacted by the mod: your turn ended at ${n(w.tokens)} tokens, under ${n(LAST_RESORT_ROOM)} short of auto-compact at ${n(hardPoint(w))}, with no request from you.`,
    'Read your durable record first (the ticket you hold, its row notes and your latest session entry), then carry on with its next action, including work you held back for want of room.',
    'If that action is waiting on someone, say what you are waiting for and stop.',
  ].join('\n')
  return pronouns ? `${text}\nYour teammates' pronouns, from the owner (the roster): ${pronouns}. Use them; never guess one from a name.` : text
}

// The guard: the room between the soft point and the hard point, and a warning when it is under
// MIN_FINISH_ROOM. That is the silent miss made loud: settings raised while a running session kept
// its old window, or a COMPACT_AFTER set too close. `live` says whether the hard point is the
// session's own figure or the estimate.
export function guard(w: Window): { room: number; warning?: string } {
  const room = hardPoint(w) - softPoint(w)
  if (room >= MIN_FINISH_ROOM) return { room }
  const how = w.hardAt !== undefined ? `read from this session (${w.hardSource ?? 'unknown'})` : 'estimated from the settings window'
  return {
    room,
    warning: `only ${n(room)} tokens between the nudge at ${n(softPoint(w))} and auto-compact at ${n(hardPoint(w))} (${how}); ${n(MIN_FINISH_ROOM)} is the minimum. Raise this session's window with /autocompact, or lower COMPACT_AFTER.`,
  }
}

// The status line, every turn: both points and the room, so a drift is visible before it bites.
// No mod-name prefix here or in any ui line: the engine prefixes every status and log line with
// "⚠ <mod name>: " itself, so a prefix of our own showed the name twice (owner, 2026-10-16).
export function statusText(w: Window): string {
  const g = guard(w)
  return `${n(w.tokens)} used, nudge at ${n(softPoint(w))}, auto-compact at ${n(hardPoint(w))}, room ${n(g.room)}${g.warning ? ' ⚠' : ''}`
}

// The nudge, marked as the mod's and not the owner's, naming the one command to run and what the
// compaction instructions must say, so the summary itself points back at the durable record.
export function nudgeText(w: Window, script: string): string {
  const left = Math.max(0, hardPoint(w) - w.tokens)
  return [
    `[self-compact mod, not the owner] ${n(w.tokens)} tokens used; auto-compact fires at about ${n(hardPoint(w))}, so about ${n(left)} remain to finish and save.`,
    'Finish at a natural stopping point and bring your durable record up to date (session entry, row notes, memory) before anything else.',
    `Then run: bash ${script} "<what the summary must keep>" and end your turn: this mod compacts the session between turns, with those instructions, and clears the request. Do not start new work first.`,
    `With nothing in hand (waiting for a ticket, a message or the owner), run it with --waiting before the text: no prompt follows the compaction, and your next wake starts your next turn.`,
    'What the summary must keep names where your record is (the ticket you hold, its row notes, your latest session entry) and the very next action standing in it, so the summary points back at the record.',
  ].join('\n')
}

// The prompt queued in the session once a compaction it asked for has happened, marked as the mod's
// and not the owner's. A compaction is not a turn, so nothing would start one otherwise and the
// session would sit at a prompt; this is what carries the agent on from its record. A request marked
// `waiting` gets no prompt: the agent has nothing to carry on with.
export const COMPACTED_TEXT = [
  '[self-compact mod, not the owner] Compacted at your request.',
  'Read your durable record first (the ticket you hold, its row notes and your latest session entry), then carry on with its next action.',
  'If that action is waiting on someone, say what you are waiting for and stop.',
].join('\n')

// The team's pronouns after a compaction. A compaction drops whatever the session was told at its
// start, and a long-running session would otherwise go back to guessing pronouns from a name. The
// roster is ROSTER_FILE, else agents/roster.json in the session's working directory; every active
// row that has `pronouns` is named, the rest left out, never guessed. No roster, or one that does
// not parse, adds nothing. (strength #6923, owner 2026-11-21)
export function rosterPathOf(env: { ROSTER_FILE?: string; PWD?: string }): string | undefined {
  if (env.ROSTER_FILE) return env.ROSTER_FILE
  return env.PWD ? `${env.PWD}/agents/roster.json` : undefined
}

// ⚠ A ROSTER MAY NAME WHERE ITS PEOPLE LIVE. Strength keeps its people outside git (#7164): its
// agents/roster.json holds the rules, the machines and `_people_file`, the path of the file holding agents,
// humans and assistants, which is all this reads. A pointer is followed once; no pointer, or text that is
// not a roster, comes back as it was.
export function peopleFileOf(rosterText: string): string | undefined {
  try {
    const p = (JSON.parse(rosterText) as { _people_file?: unknown })?._people_file
    return typeof p === 'string' && p.startsWith('/') ? p : undefined
  } catch { return undefined }
}

// Only a value in the roster's set is named (strength's ROSTER_PRONOUNS): "she", 7, ["she/her"], "She/Her" or a value
// carrying a newline is left out like a missing one, so nothing malformed reaches a prompt (#6923 review F1).
export const PRONOUNS = ['she/her', 'he/him', 'they/them'] as const

export function pronounsLine(rosterText: string): string {
  let roster: unknown
  try { roster = JSON.parse(rosterText) } catch { return '' }
  const agents = (roster as { agents?: unknown })?.agents
  if (!Array.isArray(agents)) return ''
  return agents
    .filter((a): a is { name: string; pronouns: string } =>
      !!a && a.status === 'active' && typeof a.name === 'string' && typeof a.pronouns === 'string' && (PRONOUNS as readonly string[]).includes(a.pronouns))
    .map(a => `${a.name} ${a.pronouns}`)
    .sort((x, y) => x.toLowerCase().localeCompare(y.toLowerCase()))
    .join(', ')
}

export function compactedText(pronouns: string): string {
  return pronouns
    ? `${COMPACTED_TEXT}\nYour teammates' pronouns, from the owner (the roster): ${pronouns}. Use them; never guess one from a name.`
    : COMPACTED_TEXT
}
