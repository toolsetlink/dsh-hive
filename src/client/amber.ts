import { applyHiveEvent, initialHiveState, isReadTool, isWriteTool } from '../shared/fold'
import type { HiveEvent } from '../shared/hive'
import type { HiveAgentView, SwarmSnapshot, Translate } from './model'
import { historyPages, makeReplay, treeChangeOf, type FlightRecord, type HistoryEvent } from './replay'
import { estimatedReserve, type AtlasProjectionValues, type ContextFacts, type OutlineTurn } from './atlas'
import type { ClientHost } from './store'
import { asRecord, clamp, textOf } from './utils'

export type Cell = 'system' | 'tools' | 'injection' | 'message' | 'used' | 'free' | 'reserve' | 'unknown'
export interface Segment { kind: Cell; tokens: number }

// Scale the heuristic parts to the metered pressure. Rounding cumulative boundaries
// keeps both the token sum and the 100 visible cells exact, even for small slices.
export function segmentsOf({ window, used, breakdown, reserve }: ContextFacts): Segment[] {
  if (!window || used === undefined) return []
  const parts: Segment[] = []
  const total = breakdown && breakdown.system + breakdown.tools + breakdown.message
  if (breakdown && total) {
    const injection = clamp(breakdown.injection ?? 0, 0, breakdown.message)
    const system = Math.round(used * breakdown.system / total)
    const frame = Math.round(used * (breakdown.system + breakdown.tools) / total)
    const pollen = Math.round(used * (breakdown.system + breakdown.tools + injection) / total)
    parts.push({ kind: 'system', tokens: system }, { kind: 'tools', tokens: frame - system })
    if (breakdown.injection !== undefined) parts.push({ kind: 'injection', tokens: pollen - frame })
    parts.push({ kind: 'message', tokens: used - pollen })
  } else parts.push({ kind: 'used', tokens: used })
  const free = Math.max(0, window - used)
  const reserved = Math.min(free, reserve ?? 0)
  parts.push({ kind: 'free', tokens: free - reserved })
  if (reserve !== undefined) parts.push({ kind: 'reserve', tokens: reserved })
  return parts
}

export function cellsOf(parts: Segment[]): Cell[] {
  const capacity = parts.reduce((sum, p) => sum + p.tokens, 0)
  if (!capacity) return Array<Cell>(100).fill('unknown')
  const cells: Cell[] = []
  let sum = 0
  for (const part of parts) {
    sum += part.tokens
    while (cells.length < Math.round(100 * sum / capacity)) cells.push(part.kind)
  }
  return cells
}

export type Flag = 'seal' | 'prune' | 'model' | 'skill' | 'inject' | 'error' | 'write' | 'task'
type Measure = { kind: 'system' | 'injection' | 'message'; tokens: number }
interface Row extends FlightRecord {
  measure?: Measure
  paths?: string[]
  skill?: boolean
  turn?: number
  step?: number
  tools?: number
  maxOutput?: number
  shadow?: { tokens: number; start: number; end: number; seqs?: number[] }
  replace?: { start: number; end: number }
}
export interface AgentLog { cursor: number; rows: Row[]; partial: boolean }

// DSH prices text in groups of four characters, plus block and role framing.
// Retain the scalar price only, including for a replacement spanning two pages.
function measure(raw: HistoryEvent): Measure | undefined {
  const data = asRecord(raw.data)
  const msg = raw.type === 'user/message' ? data : asRecord(data?.message)
  const content = msg?.content
  if (!Array.isArray(content)) return
  const source = asRecord(msg?.source)?.kind
  const system = raw.type === 'system/message'
  const injection = raw.type === 'developer/message' || source === 'skill-invocation' || source === 'skill-catalog'
  const cost = (s: string) => Math.ceil(s.length / 4)
  if (system) {
    const text = content.map(b => b?.type === 'text' ? String(b.text).trim() : JSON.stringify(b)).filter(Boolean).join('\n\n')
    return { kind: 'system', tokens: text ? 4 + cost(text) : 0 }
  }
  let tokens = content.length || raw.type === 'user/message' || raw.type === 'tool/result' ? 4 : 0
  for (const block of content) {
    tokens += 4
    if (typeof block?.text === 'string') tokens += cost(block.text)
    else if (block?.type === 'tool-call') tokens += cost(block.name ?? '') + cost(block.arguments ?? '')
    else tokens += cost(JSON.stringify(block))
  }
  return { kind: injection ? 'injection' : 'message', tokens }
}

function filePaths(tool: string, value: unknown): string[] | undefined {
  if (typeof value !== 'string') return
  let args
  try { args = asRecord(JSON.parse(value)) } catch { return }
  if (!args) return
  if (/apply_patch/i.test(tool)) {
    const patch = textOf(args.input) ?? textOf(args.patch) ?? ''
    const headers = patch.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm)
    const paths = [...new Set(Array.from(headers, m => m[1].trim()).filter(Boolean))]
    if (paths.length) return paths
  }
  if (!isReadTool(tool) && !isWriteTool(tool) && !/^(?:grep|search)$/.test(tool)) return
  const path = textOf(args.file_path) ?? textOf(args.filePath) ?? textOf(args.filename) ?? textOf(args.file)
    ?? textOf(args.target_file) ?? textOf(args.targetFile)
  // A search root can be a whole directory. Only an explicit file is a confirmed target.
  const target = path ?? (isReadTool(tool) || isWriteTool(tool) ? textOf(args.path) : undefined)
  return target ? [target] : undefined
}

function compactRow(agent: HiveAgentView, raw: HistoryEvent): Row | undefined {
  const { type, seq, time } = raw
  const data = asRecord(raw.data) ?? {}
  const tree = agent.isLead && type.startsWith('plugin:timeline/') ? treeChangeOf(type, data) : undefined
  let usage = data.usage
  if (!usage && (type === 'assistant/message' || type === 'assistant/attempt') && Array.isArray(data.stream)) {
    for (let i = data.stream.length - 1; i >= 0; i--) {
      const item = data.stream[i]
      if (item?.type === 'chunk' && item.chunk?.type === 'usage') { usage = item.chunk.usage; break }
    }
  }
  const attempt = type === 'assistant/attempt' && usage
  const source = usage && (attempt || !data.usage)
    ? { ...raw, type: 'assistant/message', data: { usage } } : raw
  const folded = applyHiveEvent(initialHiveState(0), source).recent[0]
  const surface = raw.surfaceOp !== undefined || type === 'system/message' || type === 'developer/message'
  if (!folded && !tree && !surface && type !== 'request/header') return
  const event: HiveEvent = attempt
    ? { seq, time, kind: 'surface', pressureTokens: folded?.pressureTokens }
    : folded ?? { seq, time, kind: tree ? 'task-tree' : 'surface' }
  const row: Row = { id: agent.id, event, tree }
  if (typeof data.turn === 'number') row.turn = data.turn
  if (typeof data.step === 'number') row.step = data.step
  if (type === 'request/header') {
    const header = asRecord(data.header)
    const tools = header?.tools
    row.tools = Array.isArray(tools) && tools.length ? 4 + Math.ceil(JSON.stringify(tools).length / 4) : 0
    const cap = asRecord(header?.config)?.maxTokens
    if (typeof cap === 'number') row.maxOutput = cap
  }
  if (type === 'tool/call') row.paths = filePaths(event.tool ?? '', data.arguments)
  if (type === 'compaction/summary' || type === 'compaction/prune') {
    const range = asRecord(data.shadowedRange)
    if (typeof range?.start === 'number' && typeof range.end === 'number' && typeof data.shadowedTokenCount === 'number') {
      row.shadow = { tokens: data.shadowedTokenCount, start: range.start, end: range.end, seqs: Array.isArray(data.shadowedSeqs) ? data.shadowedSeqs : undefined }
    }
  }
  if (surface) {
    row.measure = measure(raw)
    const op = asRecord(raw.surfaceOp)
    if (op?.op === 'replace' && typeof op.startSeq === 'number' && typeof op.endSeq === 'number') row.replace = { start: op.startSeq, end: op.endSeq }
    row.skill = asRecord(data.source)?.kind === 'skill-invocation'
  }
  return row
}

export async function readAmberAgent(client: ClientHost, agent: HiveAgentView, signal: AbortSignal, previous?: AgentLog): Promise<AgentLog> {
  const base = previous?.partial ? undefined : previous
  const floor = Math.max(agent.cut ?? 0, (base?.cursor ?? -1) + 1)
  const rows: Row[] = []
  let cursor = -1
  try {
    for await (const page of historyPages(client, agent, signal, floor)) {
      cursor = page.cursor
      for (const { event } of page.records) {
        if (event.seq < floor) continue
        const row = compactRow(agent, event)
        if (row) rows.push(row)
      }
    }
    if (base && cursor < base.cursor) return readAmberAgent(client, agent, signal)
    rows.sort((a, b) => a.event.seq - b.event.seq)
    return { rows: base ? base.rows.concat(rows) : rows, cursor, partial: false }
  } catch {
    signal.throwIfAborted()
    return recentLog(agent, previous)
  }
}

export function recentLog(agent: HiveAgentView, previous?: AgentLog): AgentLog {
  const rows = agent.recent.filter(e => e.seq > (previous?.cursor ?? -1)).map(event => ({ id: agent.id, event }))
  return { rows: previous ? previous.rows.concat(rows) : rows, cursor: rows.at(-1)?.event.seq ?? previous?.cursor ?? -1, partial: true }
}

export interface AmberPoint {
  event: HiveEvent
  at: number
  turn: number
  step: number
  context: ContextFacts
  delta?: number
  flag?: Flag
  prior?: { at: number; context: ContextFacts }
  replaced?: number
  summary?: number
  paths?: string[]
}
export interface Visit {
  at: number
  time: number
  op: 'read' | 'write'
  result: 'pending' | 'success' | 'failed'
  reads: number
  writes: number
  failed: number
  pending: number
}
export interface Flower extends Visit {
  name: string
  path: string
  firstAt: number
  first: number
  lastAt: number
}
export interface Trace {
  points: AmberPoint[]
  chapters: (OutlineTurn & { at: number; end?: number })[]
  flags: AmberPoint[]
  visits: Map<string, Visit[]>
  partial: boolean
}

export function lastAt<T extends { at: number }>(list: T[], at: number): T | undefined {
  let lo = 0, hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (list[mid].at <= at) lo = mid + 1
    else hi = mid
  }
  return list[lo - 1]
}

export function pointAt(trace: Trace, at: number) {
  return lastAt(trace.points, at)
}

// Only leave a letter after a returned flight. A new turn puts the queen back to work.
export function homecomingOf(trace: Trace, at: number) {
  const chapter = lastAt(trace.chapters, at)
  if (chapter?.end === undefined || chapter.end > at) return
  const point = pointAt(trace, chapter.end)
  if (!point || /error|fail|interrupt|cancel|abort/i.test(point.event.reason ?? '')) return
  return point
}

// A result can arrive with the next request header. Keep the last real action visible.
export function liveAction(trace: Trace) {
  for (let i = trace.points.length - 1; i >= 0; i--) {
    const point = trace.points[i]
    if (point.flag || point.paths) return point
    const { kind } = point.event
    if (kind !== 'step' && kind !== 'context' && kind !== 'surface') break
  }
  return trace.points.at(-1)
}

export function filesAt(trace: Trace, at: number): Flower[] {
  const flowers: Flower[] = []
  for (const [path, list] of trace.visits) {
    const current = lastAt(list, at)
    if (!current) continue
    flowers.push({ ...current, path, name: path.split(/[\\/]/).pop() || path, first: list[0].at, firstAt: list[0].time, lastAt: current.time })
  }
  return flowers
}

// A flower belongs to a path. Two workers visiting the same file share one bloom.
export function fieldAt(tape: AmberTape, at: number): Flower[] {
  const field = new Map<string, Flower>()
  for (const trace of tape.traces.values()) {
    for (const f of filesAt(trace, at)) {
      const other = field.get(f.path)
      if (!other) { field.set(f.path, f); continue }
      const first = other.first <= f.first ? other : f
      field.set(f.path, {
        ...(other.at > f.at ? other : f), first: first.first, firstAt: first.firstAt,
        reads: other.reads + f.reads, writes: other.writes + f.writes,
        pending: other.pending + f.pending, failed: other.failed + f.failed,
      })
    }
  }
  return [...field.values()].sort((a, b) => a.first - b.first)
}

function addVisit(trace: Trace, point: AmberPoint) {
  const { event, at } = point
  if (!event.fileOp || !point.paths) return
  const result = event.kind === 'tool-start' ? 'pending' : event.ok === false ? 'failed' : 'success'
  for (const path of point.paths) {
    const list = trace.visits.get(path) ?? []
    const last = list.at(-1)
    list.push({
      at, time: event.time, op: event.fileOp, result,
      reads: (last?.reads ?? 0) + Number(event.fileOp === 'read' && result === 'success'),
      writes: (last?.writes ?? 0) + Number(event.fileOp === 'write' && result === 'success'),
      failed: (last?.failed ?? 0) + Number(result === 'failed'),
      pending: Math.max(0, (last?.pending ?? 0) + (result === 'pending' ? 1 : -1)),
    })
    trace.visits.set(path, list)
  }
}

// Work in session sequence order before merging the family clocks. A tool call, its
// result, a shadow price and its replacement can all sit on different history pages.
function prepare(log: AgentLog, records: FlightRecord[], points: Map<HiveEvent, AmberPoint>, outline?: Map<number, OutlineTurn>) {
  const completed = new Map<string, Set<string>>()
  const calls = new Map<string, Row>()
  const special = new Map<number, Measure>()
  let system = 0, injection = 0, messages = 0
  let tools: number | undefined, maxOutput: number | undefined
  let used: number | undefined, window: number | undefined, model: string | undefined
  let turn = 0, step = 0
  for (let i = 0; i < log.rows.length; i++) {
    const row = log.rows[i]
    const event = { ...row.event }
    const before = used
    let paths = row.paths ?? (event.path ? [event.path] : undefined)
    let measure = row.measure
    let flag: Flag | undefined, replaced: number | undefined, summary: number | undefined
    if (event.kind === 'turn-start') { turn = row.turn ?? outline?.get(event.seq)?.turn ?? turn + 1; step = 0 }
    if (event.kind === 'step') { turn = row.turn ?? turn; step = row.step ?? step + 1 }
    if (row.tools !== undefined) { tools = row.tools; maxOutput = row.maxOutput }
    if (event.model && model && model !== event.model) flag = 'model'
    model = event.model ?? model
    if (event.kind === 'context') window = event.window
    else if (event.window !== undefined) window = event.window
    if ((event.kind === 'assistant' || event.kind === 'surface') && event.pressureTokens !== undefined) used = event.pressureTokens
    if (event.kind === 'tool-start' && event.callId) calls.set(event.callId, row)
    if (event.kind === 'tool-end' && event.callId) {
      const call = calls.get(event.callId)
      calls.delete(event.callId)
      if (call) {
        paths = call.paths ?? (call.event.path ? [call.event.path] : undefined)
        event.tool = call.event.tool
        event.target = call.event.target
        event.ms = Math.max(0, event.time - call.event.time)
      }
      if (event.tool === 'skill' && event.ok && measure) {
        measure = { ...measure, kind: 'injection' }
        flag = 'skill'
      }
      if (event.ok === false) flag = 'error'
      else if (paths && isWriteTool(event.tool ?? '')) flag = 'write'
    }
    if (paths) event.fileOp = isWriteTool(event.tool ?? '') ? 'write' : 'read'
    if (event.kind === 'team-task' && event.status === 'completed' && !event.removed) flag = 'task'
    if (row.tree?.tasks) {
      const tasks = row.tree.tasks.filter(task => task.status === 'completed')
      const last = completed.get(row.tree.id)
      const done = tasks.find(task => !last?.has(task.id))
      if (done) { flag = 'task'; event.subject = done.subject }
      completed.set(row.tree.id, new Set(tasks.map(task => task.id)))
    }
    if (row.tree?.remove) completed.delete(row.tree.id)
    if (event.kind === 'compaction') {
      flag = event.pruned ? 'prune' : 'seal'
      // The summary projection's shadow count is gross. Only publish a net figure
      // when the adjacent surface replacement describes the very same range.
      delete event.reclaimed
      delete event.pressureTokens
      const shadow = row.shadow
      const next = log.rows[i + 1]
      if (shadow && next?.replace && next.event.seq === event.seq + 1 &&
          next.replace.start === shadow.start && next.replace.end === shadow.end && next.measure) {
        replaced = shadow.tokens
        summary = next.measure.tokens
        event.reclaimed = Math.max(0, replaced - summary)
        if (used !== undefined) used -= replaced
        let removedMessages = replaced
        const seqs = shadow.seqs ?? [...special.keys()].filter(n => n >= shadow.start && n <= shadow.end)
        for (const seq of seqs) {
          const old = special.get(seq)
          if (old?.kind === 'system') { system -= old.tokens; removedMessages -= old.tokens }
          if (old?.kind === 'injection') injection -= old.tokens
          special.delete(seq)
        }
        messages = Math.max(0, messages - removedMessages)
        measure = next.measure
        i++
      }
    } else if (row.replace) continue
    if (measure) {
      if (measure.kind === 'system') system += measure.tokens
      else messages += measure.tokens
      if (measure.kind === 'injection') {
        injection += measure.tokens
        flag ??= row.skill ? 'skill' : 'inject'
      }
      if (measure.kind !== 'message') special.set(log.rows[i].event.seq, measure)
      if (used !== undefined) used = Math.max(0, used + measure.tokens)
    }
    const context: ContextFacts = { window, used, reserve: estimatedReserve(window, maxOutput) }
    if (used !== undefined && window) context.percent = used / window * 100
    if (tools !== undefined && system + tools + messages > 0) {
      context.breakdown = { system, tools, message: messages, injection }
    }
    if (used !== undefined) event.pressureTokens = used
    const delta = before !== undefined && used !== undefined ? used - before : undefined
    records.push({ id: row.id, event, tree: row.tree })
    points.set(event, { event, at: 0, turn, step, context, delta, paths, flag, replaced, summary })
  }
}

export function buildAmber(live: SwarmSnapshot, logs: Map<string, AgentLog>, t: Translate, projections: AtlasProjectionValues) {
  const records: FlightRecord[] = []
  const points = new Map<HiveEvent, AmberPoint>()
  const traces = new Map<string, Trace>()
  const outline = new Map(projections.outline?.map(turn => [turn.seq, turn]))
  let partial = false
  for (const agent of live.agents) {
    const log = logs.get(agent.id) ?? recentLog(agent)
    partial ||= log.partial
    traces.set(agent.id, { points: [], flags: [], chapters: [], visits: new Map(), partial: log.partial })
    prepare(log, records, points, agent.id === live.sessionId ? outline : undefined)
  }
  // Give each marker its own seek position, including a result and step at the same millisecond.
  const timeline = makeReplay(live, records, t, 160)
  for (const { agent, at, event } of timeline.beats) {
    const point = points.get(event)!
    point.at = at
    const trace = traces.get(agent.id)!
    const previous = trace.points.at(-1)
    if (event.kind === 'compaction' && previous) point.prior = { at: previous.at, context: previous.context }
    trace.points.push(point)
    if (point.flag) trace.flags.push(point)
    if (event.kind === 'turn-start') {
      const chapter = agent.id === live.sessionId ? outline.get(event.seq) : undefined
      trace.chapters.push({ at, turn: point.turn, seq: event.seq, prompt: chapter?.prompt ?? '', response: chapter?.response ?? '' })
    } else if (event.kind === 'turn-end') {
      const chapter = trace.chapters.at(-1)
      if (chapter) chapter.end = at
    }
    addVisit(trace, point)
  }
  return { timeline, partial, traces }
}

export type AmberTape = ReturnType<typeof buildAmber>

export function amberReport(tape: AmberTape) {
  const paths = new Set<string>()
  let reclaimed = 0, complete = !tape.partial
  for (const trace of tape.traces.values()) {
    for (const path of trace.visits.keys()) paths.add(path)
    for (const { event } of trace.flags) {
      if (event.kind !== 'compaction') continue
      if (event.reclaimed === undefined) complete = false
      else reclaimed += event.reclaimed
    }
  }
  return { files: tape.partial ? undefined : paths.size, reclaimed: complete ? reclaimed : undefined }
}
