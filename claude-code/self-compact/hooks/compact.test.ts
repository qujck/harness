import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import { COMPACTED_TEXT, compactedText, LAST_RESORT_INSTRUCTIONS, LAST_RESORT_ROOM, lastResortDue, lastResortText, compactWindowOf, configPath, effectiveWindow, guard, hardAtOf, nudgeDue, parseCompactAfter, parseRequest, peopleFileOf, pronounsLine, remainingFraction, requestPath, rosterPathOf, softPoint } from './compact.ts'

const v = (value: unknown) => ({ value }) as never
const SID = 'sid-1'
const HOME_PATH = `/home/me/.local/state/self-compact/${SID}.json`
const CONFIG_PATH = '/home/me/.config/self-compact/compact-after.json'

type World = {
  tokens: number
  window?: number
  settings?: object
  /** The engine's context breakdown, when the session gives one: its settled window and buffer. */
  breakdown?: { rawMaxTokens: number; source: string; buffer: number }
  /** The COMPACT_AFTER file's text, when present. */
  config?: string
  /** The request file, if present: its text and mtime. */
  request?: { text: string; mtimeMs: number }
  /** A roster file the session can read: its path and text. */
  roster?: { path: string; text: string }
  store: Record<string, unknown>
}

type Seen = { sent: string[]; compacted: object[]; logged: string[]; status: string[] }

type Stage = {
  /** The process environment the mod reads; HOME=/home/me unless a test says otherwise. */
  vars?: Record<string, string>
  /** Where the request file is expected; HOME_PATH unless a test says otherwise. */
  path?: string
  /** A hook beneath that vetoes every compaction with this reason. */
  veto?: string
}

// Every event the mod uses is answered here, once; the engine's own `turn.complete` beneath the
// plugin answers `{ text }` as core does.
function stage(on: On, w: World, seen: Seen, opts: Stage = {}) {
  const path = opts.path ?? HOME_PATH
  mock.env(on, opts.vars ?? { HOME: '/home/me' })
  on('turn.complete', ($, e) => ({ text: e.answer }))
  on('session.id', () => v(SID))
  on('session.usage', () => {
    const b = w.breakdown
    const breakdown = b && {
      rawMaxTokens: b.rawMaxTokens, maxTokens: b.rawMaxTokens, autocompactSource: b.source, totalTokens: w.tokens, percentage: 0, gridRows: [],
      categories: [{ name: 'Messages', tokens: w.tokens, color: 'x', isDeferred: false, kind: 'used' }, { name: 'Autocompact buffer', tokens: b.buffer, color: 'x', isDeferred: false, kind: 'buffer' }],
    }
    return v({ startedAt: 0, context: { tokens: w.tokens, window: w.window ?? 1_000_000, breakdown }, rateLimits: [] })
  })
  on('settings.read', () => v(w.settings ?? { autoCompactWindow: 250_000 }))
  on('fs.exists', ($, e) => v((e.path === path && w.request !== undefined) || (e.path === CONFIG_PATH && w.config !== undefined) || (w.roster !== undefined && e.path === w.roster.path)))
  on('fs.stat', ($, e) => {
    if (e.path !== path || !w.request) throw new Error(`ENOENT: ${e.path}`)
    return v({ kind: 'file', size: w.request.text.length, mtimeMs: w.request.mtimeMs, isLink: false })
  })
  on('fs.read', ($, e) => {
    if (e.path === CONFIG_PATH && w.config !== undefined) return v(w.config)
    if (w.roster && e.path === w.roster.path) return v(w.roster.text)
    if (e.path !== path || !w.request) throw new Error(`ENOENT: ${e.path}`)
    return v(w.request.text)
  })
  on('store.get', ($, e) => v(w.store[e.key]))
  on('store.set', ($, e) => { w.store[e.key] = e.value; return v(undefined) })
  on('store.delete', ($, e) => { delete w.store[e.key]; return v(undefined) })
  on('ui.log', ($, e) => { seen.logged.push(e.text); return v(undefined) })
  on('ui.status', ($, e) => { seen.status.push(e.text ?? ''); return v(undefined) })
  on('prompt.submit', ($, e) => { seen.sent.push(e.text); return { text: e.text } as never })
  on('session.compact', ($, e) => {
    if (opts.veto) return { skip: opts.veto } as never
    seen.compacted.push({ instructions: e.instructions })
    // a compaction leaves at least one message: the summary in the transcript's place
    return { messages: [{ role: 'user', text: 'summary', toolUses: [] }] } as never
  })
}

const seen = (): Seen => ({ sent: [], compacted: [], logged: [], status: [] })
const TURN = { answer: 'done', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as const

async function turn($: { turn: { complete: (e: unknown) => Promise<unknown> } }, extra: object = {}) {
  await $.turn.complete({ ...TURN, ...extra })
}

// A session on a 300k window the engine reports itself: auto-compact at 300k − 33k = 267k.
const LIVE_300K = { rawMaxTokens: 300_000, source: 'settings', buffer: 33_000 }

test('under the threshold nothing is sent and nothing compacts; the status line shows both points', async ($, on) => {
  const s = seen(); const w: World = { tokens: 150_000, store: {} }
  stage(on, w, s)
  await turn($ as never)
  expect(s.sent).toEqual([]); expect(s.compacted).toEqual([]); expect(s.logged).toEqual([])
  expect(s.status).toEqual(['150,000 used, nudge at 173,600, auto-compact at 217,000, room 43,400'])
})

test('with no COMPACT_AFTER, at 20% of the room ONE nudge goes out, naming the script and the mod; later turns do not repeat it', async ($, on) => {
  const s = seen(); const w: World = { tokens: 200_000, store: {} }
  stage(on, w, s)
  await turn($ as never)
  expect(s.sent.length).toBe(1)
  expect(s.sent[0]).toContain('[self-compact mod, not the owner] 200,000 tokens used; auto-compact fires at about 217,000, so about 17,000 remain')
  expect(s.sent[0]).toContain('compact-me.sh "<what the summary must keep>"')
  expect(s.sent[0]).toContain('session entry')
  expect(s.sent[0]).toContain('the very next action standing in it')
  w.tokens = 207_000                    // 10,000 left: not yet the last resort
  await turn($ as never)
  await turn($ as never)
  expect(s.sent.length).toBe(1)
  expect(s.compacted).toEqual([])
})

test('a compaction drops the count and re-arms the nudge for the next fill', async ($, on) => {
  const s = seen(); const w: World = { tokens: 205_000, store: {} }
  stage(on, w, s)
  await turn($ as never)
  expect(s.sent.length).toBe(1)
  w.tokens = 60_000                     // compacted (by whoever)
  await turn($ as never)
  expect(s.sent.length).toBe(1)
  w.tokens = 230_000                    // filled again
  await turn($ as never)
  expect(s.sent.length).toBe(2)
})

test('COMPACT_AFTER from the config file is the nudge point: default 200k on a live 300k window, room 67k, no warning', async ($, on) => {
  const s = seen(); const w: World = { tokens: 199_999, store: {}, breakdown: LIVE_300K, config: '{"default":200000}' }
  stage(on, w, s)
  await turn($ as never)
  expect(s.sent).toEqual([])
  expect(s.status.at(-1)).toBe('199,999 used, nudge at 200,000, auto-compact at 267,000, room 67,000')
  w.tokens = 200_000
  await turn($ as never)
  expect(s.sent.length).toBe(1)
  expect(s.sent[0]).toContain('200,000 tokens used; auto-compact fires at about 267,000, so about 67,000 remain')
  expect(s.logged).toEqual([])
})

test('a per-agent entry, keyed by the launch line\'s GIT_AUTHOR_NAME, wins over the default; another name gets the default', async ($, on) => {
  const config = '{"default":200000,"agents":{"Vera":230000}}'
  const s = seen(); const w: World = { tokens: 215_000, store: {}, breakdown: LIVE_300K, config }
  stage(on, w, s, { vars: { HOME: '/home/me', GIT_AUTHOR_NAME: 'Vera' } })
  await turn($ as never)
  expect(s.sent).toEqual([])
  expect(s.status.at(-1)).toContain('nudge at 230,000')
  w.tokens = 230_000
  await turn($ as never)
  expect(s.sent.length).toBe(1)
  // the file is re-read every turn end: a change needs no restart
  w.config = '{"default":200000,"agents":{"Vera":240000}}'
  w.tokens = 235_000
  await turn($ as never)
  expect(s.status.at(-1)).toContain('nudge at 240,000')
  expect(parseCompactAfter(config, 'Cara')).toEqual({ compactAfter: 200_000 })
})

test('the GUARD: a session still on its old 250k window with COMPACT_AFTER 200k has 17k of room, which is said once, in the status line and the log', async ($, on) => {
  // settings were raised to 300k, but this running session settled at 250k when it started
  const s = seen(); const w: World = { tokens: 100_000, store: {}, settings: { autoCompactWindow: 300_000 }, breakdown: { rawMaxTokens: 250_000, source: 'settings', buffer: 33_000 }, config: '{"default":200000}' }
  stage(on, w, s)
  await turn($ as never)
  await turn($ as never)
  expect(s.status.at(-1)).toBe('100,000 used, nudge at 200,000, auto-compact at 217,000, room 17,000 ⚠')
  expect(s.logged).toEqual(['only 17,000 tokens between the nudge at 200,000 and auto-compact at 217,000 (read from this session (settings)); 40,000 is the minimum. Raise this session\'s window with /autocompact, or lower COMPACT_AFTER.'])
  // /autocompact 300000 in that session clears it
  w.breakdown = LIVE_300K
  await turn($ as never)
  expect(s.status.at(-1)).toBe('100,000 used, nudge at 200,000, auto-compact at 267,000, room 67,000')
  expect(s.logged.length).toBe(1)
})

test('a garbled COMPACT_AFTER file changes nothing and is named once; the 20% rule applies (NEGATIVE CONTROL)', async ($, on) => {
  const s = seen(); const w: World = { tokens: 150_000, store: {}, breakdown: LIVE_300K, config: '{"default":"lots"}' }
  stage(on, w, s)
  await turn($ as never)
  await turn($ as never)
  expect(s.sent).toEqual([])
  expect(s.logged).toEqual([`${CONFIG_PATH} ignored — "default" is not a positive number`])
  expect(s.status.at(-1)).toBe('150,000 used, nudge at 213,600, auto-compact at 267,000, room 53,400')
})

test('the live breakdown beats the settings estimate: a session the engine says is on 300k is not nudged at the 250k point', async ($, on) => {
  const s = seen(); const w: World = { tokens: 200_000, store: {}, breakdown: LIVE_300K }
  stage(on, w, s)
  await turn($ as never)
  expect(s.sent).toEqual([])
  w.tokens = 213_600
  await turn($ as never)
  expect(s.sent.length).toBe(1)
})

test('a request file compacts the session with its instructions, once; the follow-up prompt goes out and no nudge rides along', async ($, on) => {
  const s = seen(); const w: World = { tokens: 210_000, store: {}, request: { text: '{"instructions":"keep the plan"}', mtimeMs: 1000 } }
  stage(on, w, s)
  await turn($ as never)
  expect(s.compacted).toEqual([{ instructions: 'keep the plan' }])
  // past the soft point, so a nudge would be due: the one prompt sent is the mod's follow-up, not that
  expect(s.sent).toEqual([COMPACTED_TEXT])
  expect(s.logged).toEqual(["compacted at the agent's request"])
  // the same file, unchanged, is not acted on again; a rewritten one is
  w.tokens = 40_000
  await turn($ as never)
  expect(s.compacted.length).toBe(1)
  w.request = { text: '{}', mtimeMs: 2000 }
  await turn($ as never)
  expect(s.compacted.length).toBe(2)
  expect(s.compacted[1]).toEqual({ instructions: undefined })
  expect(s.sent).toEqual([COMPACTED_TEXT, COMPACTED_TEXT])
})

test('a compaction the agent asked for is followed by ONE prompt telling it to read its record and carry on', async ($, on) => {
  const s = seen(); const w: World = { tokens: 100_000, store: {}, request: { text: '{}', mtimeMs: 7 } }
  stage(on, w, s)
  await turn($ as never)
  expect(s.compacted.length).toBe(1)
  expect(s.sent.length).toBe(1)
  expect(s.sent[0]).toBe(COMPACTED_TEXT)
  expect(s.sent[0]).toContain('[self-compact mod, not the owner] Compacted at your request.')
  expect(s.sent[0]).toContain('Read your durable record first')
  expect(s.sent[0]).toContain('If that action is waiting on someone, say what you are waiting for and stop.')
  // the same request, unchanged, is not acted on again, so no second prompt
  await turn($ as never)
  await turn($ as never)
  expect(s.compacted.length).toBe(1)
  expect(s.sent).toEqual([COMPACTED_TEXT])
})

test('a request marked waiting compacts the session and sends NO follow-up prompt', async ($, on) => {
  const s = seen(); const w: World = { tokens: 210_000, store: {}, request: { text: '{"instructions":"keep the record path","waiting":true}', mtimeMs: 11 } }
  stage(on, w, s)
  await turn($ as never)
  expect(s.compacted).toEqual([{ instructions: 'keep the record path' }])
  // past the soft point, yet nothing at all is sent: no follow-up and no nudge
  expect(s.sent).toEqual([])
  expect(s.logged).toEqual(["compacted at the agent's request; it is waiting, so no prompt follows"])
  // the same request is not acted on again; a later one without waiting is followed as before
  w.tokens = 40_000
  await turn($ as never)
  expect(s.compacted.length).toBe(1)
  w.request = { text: '{"waiting":false}', mtimeMs: 12 }
  await turn($ as never)
  expect(s.sent).toEqual([COMPACTED_TEXT])
})

test('a garbled request compacts nothing and says why once (the NEGATIVE CONTROL)', async ($, on) => {
  const s = seen(); const w: World = { tokens: 100_000, store: {}, request: { text: 'not json', mtimeMs: 5 } }
  stage(on, w, s)
  await turn($ as never)
  await turn($ as never)
  expect(s.compacted).toEqual([])
  expect(s.sent).toEqual([])
  expect(s.logged).toEqual([`${HOME_PATH} ignored — the request file is not JSON`])
})

test('a vetoed compaction is reported, not retried, and nothing is queued after it', async ($, on) => {
  const s = seen(); const w: World = { tokens: 100_000, store: {}, request: { text: '{}', mtimeMs: 5 } }
  stage(on, w, s, { veto: 'off' })
  await turn($ as never)
  await turn($ as never)
  expect(s.compacted).toEqual([])
  expect(s.sent).toEqual([])
  expect(s.logged).toEqual(['a hook vetoed the compaction — off'])
})

// harness#512: the test reviewer, nudged at 200k on a live 300k window, ended a turn at 263,335 (3,665 short of
// auto-compact), would not start a review in that room, and its own compact-me.sh was refused by a permission
// check. Idle, it spent nothing, so auto-compact never fired: ten hours with a red-main repair waiting on it.
test('the LAST RESORT: a turn ending under 10,000 short of auto-compact with no request is compacted by the mod, once, and carried on', async ($, on) => {
  const s = seen(); const w: World = { tokens: 200_000, store: {}, breakdown: LIVE_300K, config: '{"default":200000}' }
  stage(on, w, s)
  await turn($ as never)
  expect(s.sent.length).toBe(1)                          // the nudge, which the agent did not act on
  expect(s.compacted).toEqual([])
  w.tokens = 263_335
  await turn($ as never)
  expect(s.compacted).toEqual([{ instructions: LAST_RESORT_INSTRUCTIONS }])
  expect(s.sent.length).toBe(2)
  expect(s.sent[1]).toBe(lastResortText({ tokens: 263_335, compactWindow: 250_000, hardAt: 267_000 }))
  expect(s.sent[1]).toContain('[self-compact mod, not the owner] Compacted by the mod: your turn ended at 263,335 tokens, under 10,000 short of auto-compact at 267,000')
  expect(s.sent[1]).toContain('including work you held back for want of room')
  expect(s.logged).toEqual(['compacted by the mod: the turn ended at 263335 tokens, under 10000 short of auto-compact, with no request'])
  // the same fill is not compacted twice, even if the count has not moved (the engine answered late)
  await turn($ as never)
  expect(s.compacted.length).toBe(1)
  // after the compaction the count drops, which re-arms both the nudge and the last resort
  w.tokens = 40_000
  await turn($ as never)
  w.tokens = 260_000
  await turn($ as never)
  expect(s.compacted.length).toBe(2)
})

test('the last resort\'s edge: exactly 10,000 left compacts nothing, one token more does (NEGATIVE CONTROL)', async ($, on) => {
  const s = seen(); const w: World = { tokens: 257_000, store: {}, breakdown: LIVE_300K, config: '{"default":200000}' }
  stage(on, w, s)
  await turn($ as never)
  expect(s.compacted).toEqual([])
  w.tokens = 257_001
  await turn($ as never)
  expect(s.compacted).toEqual([{ instructions: LAST_RESORT_INSTRUCTIONS }])
})

test('a request the agent wrote wins over the last resort: its instructions are used and its own follow-up goes out', async ($, on) => {
  const s = seen(); const w: World = { tokens: 263_000, store: {}, breakdown: LIVE_300K, request: { text: '{"instructions":"keep zp437"}', mtimeMs: 3 } }
  stage(on, w, s)
  await turn($ as never)
  expect(s.compacted).toEqual([{ instructions: 'keep zp437' }])
  expect(s.sent).toEqual([COMPACTED_TEXT])
})

test('a vetoed last resort is reported once and not retried in the same fill; the next turn falls back to the one nudge', async ($, on) => {
  const s = seen(); const w: World = { tokens: 263_000, store: {}, breakdown: LIVE_300K, config: '{"default":200000}' }
  stage(on, w, s, { veto: 'off' })
  await turn($ as never)
  expect(s.sent).toEqual([])
  await turn($ as never)
  await turn($ as never)
  expect(s.compacted).toEqual([])
  expect(s.sent.length).toBe(1)
  expect(s.sent[0]).toContain('263,000 tokens used; auto-compact fires at about 267,000, so about 4,000 remain')
  expect(s.logged).toEqual(['a hook vetoed the last-resort compaction — off'])
})

test('the last resort\'s pure parts: due under the room, once per fill, re-armed by a drop; the pronouns ride along', () => {
  const w = { tokens: 258_000, compactWindow: 300_000, hardAt: 267_000 }
  expect(LAST_RESORT_ROOM).toBe(10_000)
  expect(lastResortDue(w, undefined)).toBe(true)
  expect(lastResortDue(w, 258_000)).toBe(false)
  expect(lastResortDue(w, 259_000)).toBe(true)
  expect(lastResortDue({ ...w, tokens: 257_000 }, undefined)).toBe(false)
  expect(lastResortText(w, 'Ada she/her')).toContain("Your teammates' pronouns, from the owner (the roster): Ada she/her.")
  expect(lastResortText(w)).not.toContain('pronouns')
})

test("a subagent's turn is passed through untouched", async ($, on) => {
  const s = seen(); const w: World = { tokens: 240_000, store: {}, request: { text: '{}', mtimeMs: 5 } }
  stage(on, w, s)
  await turn($ as never, { agentId: 'a-1' })
  expect(s.sent).toEqual([]); expect(s.compacted).toEqual([])
})

test('the request path is under $XDG_STATE_HOME when set, and is only ever this session\'s', async ($, on) => {
  const s = seen(); const w: World = { tokens: 100_000, store: {}, request: { text: '{}', mtimeMs: 5 } }
  stage(on, w, s, { vars: { HOME: '/home/me', XDG_STATE_HOME: '/var/state' }, path: `/var/state/self-compact/${SID}.json` })
  await turn($ as never)
  expect(s.compacted.length).toBe(1)
  expect(requestPath('abc', { HOME: '/h' })).toBe('/h/.local/state/self-compact/abc.json')
  expect(() => requestPath('../other', { HOME: '/h' })).toThrow()
  expect(() => requestPath('abc', {})).toThrow()
  expect(configPath({ HOME: '/h' })).toBe('/h/.config/self-compact/compact-after.json')
  expect(configPath({ HOME: '/h', XDG_CONFIG_HOME: '/etc/x' })).toBe('/etc/x/self-compact/compact-after.json')
  expect(configPath({})).toBe(undefined)
})

test('with neither HOME nor XDG_STATE_HOME the turn logs one line and does nothing else', async ($, on) => {
  const s = seen(); const w: World = { tokens: 240_000, store: {} }
  stage(on, w, s, { vars: {} })
  await turn($ as never)
  expect(s.sent).toEqual([]); expect(s.compacted).toEqual([])
  expect(s.logged.length).toBe(1)
  expect(s.logged[0]).toContain('neither XDG_STATE_HOME nor HOME')
})

test('pure parts: window arithmetic, settings fallback, breakdown reading, config and request parsing, the guard', async () => {
  // the estimate: 250k − 33k = 217k; remaining is measured against THAT, not the nominal window
  expect(effectiveWindow({ tokens: 0, compactWindow: 250_000 })).toBe(217_000)
  expect(effectiveWindow({ tokens: 0, compactWindow: 20_000 })).toBe(0)
  expect(remainingFraction({ tokens: 173_600, compactWindow: 250_000 })).toBe(0.2)
  expect(remainingFraction({ tokens: 300_000, compactWindow: 250_000 })).toBe(0)
  expect(remainingFraction({ tokens: 1, compactWindow: 0 })).toBe(0)
  expect(compactWindowOf({ autoCompactWindow: 250_000 }, 1_000_000)).toBe(250_000)
  expect(compactWindowOf({}, 1_000_000)).toBe(1_000_000)
  expect(compactWindowOf({ autoCompactWindow: 'big' }, 1_000_000)).toBe(1_000_000)
  // the session's own figure: settled window less every buffer row
  expect(hardAtOf({ rawMaxTokens: 300_000, autocompactSource: 'env', categories: [{ kind: 'used', tokens: 5 }, { kind: 'buffer', tokens: 33_000 }] })).toEqual({ hardAt: 267_000, source: 'env' })
  expect(hardAtOf({ rawMaxTokens: 300_000 })).toEqual({ hardAt: 300_000, source: 'unknown' })
  expect(hardAtOf(undefined)).toBe(undefined)
  expect(hardAtOf({ rawMaxTokens: 0 })).toBe(undefined)
  // on 250k with no COMPACT_AFTER the nudge is due at 173,600 used (20% of 217k left), ~43k before auto-compact
  expect(softPoint({ tokens: 0, compactWindow: 250_000 })).toBe(173_600)
  expect(nudgeDue({ tokens: 173_599, compactWindow: 250_000 }, undefined)).toBe(false)
  expect(nudgeDue({ tokens: 173_600, compactWindow: 250_000 }, undefined)).toBe(true)
  expect(nudgeDue({ tokens: 184_000, compactWindow: 250_000 }, undefined)).toBe(true)
  expect(nudgeDue({ tokens: 210_000, compactWindow: 250_000 }, 200_000)).toBe(false)
  // with COMPACT_AFTER the soft point is exactly that
  expect(softPoint({ tokens: 0, compactWindow: 250_000, compactAfter: 200_000 })).toBe(200_000)
  expect(nudgeDue({ tokens: 199_999, compactWindow: 300_000, hardAt: 267_000, compactAfter: 200_000 }, undefined)).toBe(false)
  expect(nudgeDue({ tokens: 200_000, compactWindow: 300_000, hardAt: 267_000, compactAfter: 200_000 }, undefined)).toBe(true)
  // the guard: 40k minimum, estimate named as such when there is no live figure
  expect(guard({ tokens: 0, compactWindow: 300_000, hardAt: 267_000, compactAfter: 200_000 })).toEqual({ room: 67_000 })
  expect(guard({ tokens: 0, compactWindow: 300_000, hardAt: 267_000, compactAfter: 227_000 })).toEqual({ room: 40_000 })
  expect(guard({ tokens: 0, compactWindow: 250_000, compactAfter: 200_000 }).warning).toContain('(estimated from the settings window)')
  // config parsing
  expect(parseCompactAfter('{"default":200000}', 'Cara')).toEqual({ compactAfter: 200_000 })
  expect(parseCompactAfter('{"default":200000,"agents":{"Cara":230000}}', 'Cara')).toEqual({ compactAfter: 230_000 })
  expect(parseCompactAfter('{"agents":{"Cara":230000}}', 'Ed')).toEqual({ compactAfter: undefined })
  expect(parseCompactAfter('{"default":200000}', undefined)).toEqual({ compactAfter: 200_000 })
  expect(parseCompactAfter('{}', 'Cara')).toEqual({ compactAfter: undefined })
  expect(parseCompactAfter('nope', 'Cara')).toEqual({ refuse: 'the COMPACT_AFTER file is not JSON' })
  expect(parseCompactAfter('[]', 'Cara')).toEqual({ refuse: 'the COMPACT_AFTER file is not a JSON object' })
  expect(parseCompactAfter('{"agents":[]}', 'Cara')).toEqual({ refuse: '"agents" is not an object' })
  expect(parseCompactAfter('{"agents":{"Cara":-1}}', 'Cara')).toEqual({ refuse: '"agents"."Cara" is not a positive number' })
  expect(parseRequest('{}')).toEqual({ request: {} })
  expect(parseRequest('{"instructions":"x"}')).toEqual({ request: { instructions: 'x' } })
  expect(parseRequest('[]')).toEqual({ refuse: 'the request file is not a JSON object' })
  expect(parseRequest('{"instructions":3}')).toEqual({ refuse: '"instructions" is not a string' })
  expect(parseRequest('{"instructions":"x","waiting":true}')).toEqual({ request: { instructions: 'x', waiting: true } })
  expect(parseRequest('{"waiting":false}')).toEqual({ request: {} })
  expect(parseRequest('{"waiting":"yes"}')).toEqual({ refuse: '"waiting" is not true or false' })
})

// ── the team's pronouns after a compaction (strength #6923) ─────────────────────────────────────
const ROSTER = JSON.stringify({ agents: [
  { name: 'Zed', status: 'active', pronouns: 'he/him' }, { name: 'amy', status: 'active', pronouns: 'she/her' },
  { name: 'Bare', status: 'active' }, { name: 'Old', status: 'retired', pronouns: 'she/her' }] })
const LINE = "Your teammates' pronouns, from the owner (the roster): amy she/her, Zed he/him. Use them; never guess one from a name."

test('the pronouns line names active rows that have pronouns, sorted, and leaves the rest out', () => {
  expect(pronounsLine(ROSTER)).toBe('amy she/her, Zed he/him')
  expect(pronounsLine('not json')).toBe('')
  expect(pronounsLine('{"agents":"x"}')).toBe('')
  expect(pronounsLine('{"agents":[{"name":"Bare","status":"active"}]}')).toBe('')
  for (const bad of ['"she"', '7', '["she/her"]', '"She/Her"', '"she/her\\nX"', '""']) {
    expect(pronounsLine(`{"agents":[{"name":"Zed","status":"active","pronouns":"he/him"},{"name":"Odd","status":"active","pronouns":${bad}}]}`)).toBe('Zed he/him')
  }
  expect(compactedText('')).toBe(COMPACTED_TEXT)
  expect(compactedText('amy she/her')).toBe(`${COMPACTED_TEXT}\nYour teammates' pronouns, from the owner (the roster): amy she/her. Use them; never guess one from a name.`)
})

test('the roster is ROSTER_FILE, else agents/roster.json in the working directory, else none', () => {
  expect(rosterPathOf({ ROSTER_FILE: '/r.json', PWD: '/w' })).toBe('/r.json')
  expect(rosterPathOf({ PWD: '/w' })).toBe('/w/agents/roster.json')
  expect(rosterPathOf({})).toBeUndefined()
})

test('after a compaction the prompt names the team\'s pronouns from ROSTER_FILE', async ($, on) => {
  const s = seen(); const w: World = { tokens: 100_000, store: {}, request: { text: '{}', mtimeMs: 7 }, roster: { path: '/r/roster.json', text: ROSTER } }
  stage(on, w, s, { vars: { HOME: '/home/me', ROSTER_FILE: '/r/roster.json' } })
  await turn($ as never)
  expect(s.sent).toEqual([`${COMPACTED_TEXT}\n${LINE}`])
})

test('…and from agents/roster.json in the working directory when ROSTER_FILE is unset', async ($, on) => {
  const s = seen(); const w: World = { tokens: 100_000, store: {}, request: { text: '{}', mtimeMs: 7 }, roster: { path: '/tree/agents/roster.json', text: ROSTER } }
  stage(on, w, s, { vars: { HOME: '/home/me', PWD: '/tree' } })
  await turn($ as never)
  expect(s.sent).toEqual([`${COMPACTED_TEXT}\n${LINE}`])
})

test('a roster that does not parse still sends the plain follow-up', async ($, on) => {
  const s = seen(); const w: World = { tokens: 100_000, store: {}, request: { text: '{}', mtimeMs: 7 }, roster: { path: '/r/roster.json', text: '{oops' } }
  stage(on, w, s, { vars: { HOME: '/home/me', ROSTER_FILE: '/r/roster.json' } })
  await turn($ as never)
  expect(s.sent).toEqual([COMPACTED_TEXT])
})

test('…and so does one that is not there', async ($, on) => {
  const s = seen(); const w: World = { tokens: 100_000, store: {}, request: { text: '{}', mtimeMs: 7 } }
  stage(on, w, s, { vars: { HOME: '/home/me', ROSTER_FILE: '/nowhere.json' } })
  await turn($ as never)
  expect(s.sent).toEqual([COMPACTED_TEXT])
})

test('a roster that names its people file is followed to it (strength #7164)', () => {
  expect(peopleFileOf('{"_people_file":"/srv/strength/roster.json","machines":[]}')).toBe('/srv/strength/roster.json')
  expect(peopleFileOf('{"agents":[]}')).toBeUndefined()
  expect(peopleFileOf('{"_people_file":"relative.json"}')).toBeUndefined()
  expect(peopleFileOf('{"_people_file":7}')).toBeUndefined()
  expect(peopleFileOf('not json')).toBeUndefined()
})
