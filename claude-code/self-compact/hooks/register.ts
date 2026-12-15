import type { EngineInterface, Register } from 'claude-code'
import { compactedText, compactWindowOf, headless, configPath, guard, hardAtOf, nudgeDue, nudgeText, parseCompactAfter, parseRequest, peopleFileOf, pronounsLine, requestPath, rosterPathOf, softPoint, statusText, type Window } from './compact.ts'

// Store keys. One store serves every session on the machine, so each is kept under this session's id (`own`): the
// token count at the last nudge (dropped once the count is under the soft point), the mtime of the last request file
// acted on (a file is acted on once; the agent may write it again), and the last guard warning and config refusal
// logged (each is logged once, not every turn).
const NUDGED_AT = 'nudgedAtTokens'
const HANDLED_MTIME = 'handledRequestMtimeMs'
const WARNED = 'guardWarningLogged'
const REFUSED = 'configRefusalLogged'
const own = async ($: EngineInterface, key: string) => `${key}:${await $.session.id()}`

async function envOf($: EngineInterface) {
  return {
    XDG_STATE_HOME: await $.env.get('XDG_STATE_HOME'),
    XDG_CONFIG_HOME: await $.env.get('XDG_CONFIG_HOME'),
    HOME: await $.env.get('HOME'),
  }
}

// Where this session's request file is: its OWN id in the path and nothing else. There is no way to
// name another session here, and `$.session.compact` takes no target, so a request can only ever
// compact the session that reads it.
async function ownRequestPath($: EngineInterface): Promise<string> {
  return requestPath(await $.session.id(), await envOf($))
}

// Where Claude Code writes `<pid>.json` for every live session: under its config directory, which is
// `$CLAUDE_CONFIG_DIR` when set and `~/.claude` otherwise.
async function sessionsDir($: EngineInterface): Promise<string | undefined> {
  const config = await $.env.get('CLAUDE_CONFIG_DIR')
  if (config) return `${config}/sessions`
  const home = await $.env.get('HOME')
  return home ? `${home}/.claude/sessions` : undefined
}

type SessionFile = { sessionId?: string; entrypoint?: string | null; updatedAt?: number | null }

// This session's own file: the newest session file carrying this session's id (an earlier process of the
// same conversation leaves its file behind). Undefined when none carries it.
async function ownFileOf($: EngineInterface): Promise<SessionFile | undefined> {
  const dir = await sessionsDir($)
  if (!dir) return undefined
  const id = await $.session.id()
  let best: SessionFile | undefined
  for (const entry of await $.fs.list(dir).catch(() => [])) {
    if (!/^\d+\.json$/.test(entry.name)) continue
    const text = await $.fs.read(`${dir}/${entry.name}`).catch(() => undefined)
    if (typeof text !== 'string') continue
    let file: SessionFile
    try { file = JSON.parse(text) } catch { continue }
    if (file.sessionId !== id) continue
    if (!best || (file.updatedAt ?? 0) > (best.updatedAt ?? 0)) best = file
  }
  return best
}

// COMPACT_AFTER for this agent: the config file is read every turn end (no restart to change it),
// the agent is the launch line's GIT_AUTHOR_NAME. No file, or no entry for this agent, means none.
async function compactAfterOf($: EngineInterface): Promise<number | undefined> {
  const path = configPath(await envOf($))
  if (!path || !(await $.fs.exists(path))) return undefined
  const parsed = parseCompactAfter(await $.fs.read(path), await $.env.get('GIT_AUTHOR_NAME'))
  if ('refuse' in parsed) {
    const line = `${path} ignored — ${parsed.refuse}`
    const key = await own($, REFUSED)
    if ((await $.store.get(key)) !== line) { await $.store.set(key, line); $.ui.log(line) }
    return undefined
  }
  return parsed.compactAfter
}

// The window as this session has it. The breakdown (`summary`: local estimates, no API call) carries
// the session's SETTLED window and its buffer row, so the hard point is read, not assumed: a running
// session keeps the window it started with, or the one /autocompact gave it, whatever the settings
// file says now. Without a breakdown the settings window less the measured reserve stands in.
async function windowOf($: EngineInterface): Promise<Window | undefined> {
  const { context } = await $.session.usage({ breakdown: 'summary' })
  if (typeof context.tokens !== 'number') return undefined
  const settings = await $.settings.read().catch(() => ({}))
  const live = hardAtOf((context as { breakdown?: unknown }).breakdown)
  return {
    tokens: context.tokens,
    compactWindow: compactWindowOf(settings, context.window),
    hardAt: live?.hardAt,
    hardSource: live?.source,
    compactAfter: await compactAfterOf($),
  }
}

// The team's pronouns from the roster, or '' when there is none to read: a missing or unreadable roster
// must never stop the prompt that carries the agent on.
async function pronounsOf($: EngineInterface): Promise<string> {
  const path = rosterPathOf({ ROSTER_FILE: await $.env.get('ROSTER_FILE'), PWD: await $.env.get('PWD') })
  if (!path) return ''
  try {
    if (!(await $.fs.exists(path))) return ''
    const text = await $.fs.read(path), people = peopleFileOf(text)
    return pronounsLine(people ? await $.fs.read(people) : text)
  } catch { return '' }
}

// A request file newer than the last one handled is read, acted on, and remembered by its mtime.
// The compact call runs between turns and rejects while a turn runs, so a request written mid-turn
// is simply read at the next turn's end. A compaction that happened is followed by one prompt of
// the mod's own: a compaction is not a turn, so without it the session would wait for input, and
// the standing rule to read the durable record first would never fire. A request marked `waiting` is
// the exception: the agent has nothing in hand, and its next wake starts its next turn. A veto or a
// refused request compacted nothing, so neither is followed by anything.
async function actOnRequest($: EngineInterface, path: string): Promise<boolean> {
  if (!(await $.fs.exists(path))) return false
  const { mtimeMs } = await $.fs.stat(path)
  // a session with no mtime of its own goes by the bare key, the last request handled before they were kept by session
  const key = await own($, HANDLED_MTIME)
  const handled = (await $.store.get(key)) ?? (await $.store.get(HANDLED_MTIME))
  if (typeof handled === 'number' && mtimeMs <= handled) return false
  await $.store.set(key, mtimeMs)
  const parsed = parseRequest(await $.fs.read(path))
  if ('refuse' in parsed) {
    $.ui.log(`${path} ignored — ${parsed.refuse}`)
    return false
  }
  const result = await $.session.compact(parsed.request.instructions === undefined ? {} : { instructions: parsed.request.instructions })
  if ('skip' in result && result.skip) {
    $.ui.log(`a hook vetoed the compaction — ${result.skip}`)
    return true
  }
  if (parsed.request.waiting) {
    $.ui.log('compacted at the agent\'s request; it is waiting, so no prompt follows')
    return true
  }
  $.ui.log('compacted at the agent\'s request')
  await $.prompt.submit({ text: compactedText(await pronounsOf($)) })
  return true
}

// Every turn: the status line shows both points and the room; a guard warning is logged once per
// distinct text. Once per fill: when the soft point is reached and nothing has been requested, the
// agent is asked (as a prompt of its own, marked as the mod's) to find a stopping point and run
// compact-me.sh.
async function reportAndNudge($: EngineInterface): Promise<void> {
  const w = await windowOf($)
  if (!w) return
  $.ui.status(statusText(w))
  const { warning } = guard(w)
  const warnedKey = await own($, WARNED), nudgedKey = await own($, NUDGED_AT)
  if (warning && (await $.store.get(warnedKey)) !== warning) { await $.store.set(warnedKey, warning); $.ui.log(warning) }
  if (!warning && (await $.store.get(warnedKey)) !== undefined) await $.store.delete(warnedKey)
  const nudgedAt = await $.store.get(nudgedKey)
  const prior = typeof nudgedAt === 'number' ? nudgedAt : undefined
  if (prior !== undefined && w.tokens < softPoint(w)) await $.store.delete(nudgedKey)
  if (!nudgeDue(w, prior)) return
  await $.store.set(nudgedKey, w.tokens)
  await $.prompt.submit({ text: nudgeText(w, `${$.plugin.root}/compact-me.sh`) })
}

// After every main-loop turn (a subagent's or fork's turns are passed through untouched): act on a
// request if one is waiting, else report and nudge if the window says so. A headless run (`claude -p`)
// answers once and ends, so it is left alone: a nudge would arrive as its next prompt and be answered in
// place of its task. Errors are logged, never thrown into the turn.
export const register: Register = on => {
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if ((e as { agentId?: string }).agentId !== undefined) return result
    try {
      if (headless(await ownFileOf($))) return result
      const path = await ownRequestPath($)
      if (!(await actOnRequest($, path))) await reportAndNudge($)
    } catch (err) {
      $.ui.log(String(err))
    }
    return result
  })
}
