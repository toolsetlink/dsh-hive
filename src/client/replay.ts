import { applyHiveEvent, initialHiveState, isWriteTool, mergeFileEvent } from '../shared/fold'
import { HIVE_MESSAGES_MAX, HIVE_RECENT_MAX, type HiveEvent } from '../shared/hive'
import {
  COMBO_WINDOW_MS, TICKER_MAX, emptyTotals, isScoringKind, treeTasksOf, verbKeyOf,
  type Broadcast, type HiveAgentView, type HiveTaskView, type SwarmSnapshot, type Translate,
} from './model'
import type { ClientHost } from './store'
import { asRecord, clamp, formatCompact, textOf } from './utils'

export interface HistoryEvent {
  seq: number
  time: number
  type: string
  data: unknown
  surfaceOp?: unknown
}

interface HistoryPage {
  cursor: number
  records: { event: HistoryEvent }[]
  hasMore: boolean
}

interface SessionHistory {
  events(request: {
    address: { kind: 'session'; sessionId: string } | {
      kind: 'subagent'; parentSessionId: string; childSessionId: string; mode: 'unknown'
    }
    maxMessages: number
    throughSeq?: number
    beforeSeq?: number
  }, signal: AbortSignal): Promise<{ ok: true; value: HistoryPage } | { ok: false }>
}

export interface FlightRecord {
  id: string
  event: HiveEvent
  tree?: { id: string; tasks?: HiveTaskView[]; remove?: boolean }
}

// Timeline edits contain whole trees, notes and descriptions. Keep just
// the visible leaf titles and states, never the source record.
export function treeChangeOf(type: string, value: unknown): FlightRecord['tree'] {
  const data = asRecord(value)
  if (type === 'plugin:timeline/tree' || (type === 'plugin:timeline/import' && !data?.prepared)) {
    const tree = asRecord(data?.tree)
    const id = textOf(tree?.id)
    if (id) return { id, tasks: treeTasksOf(tree) }
  }
  const id = textOf(data?.treeId)
  if (id && type === 'plugin:timeline/select') return { id }
  if (id && type === 'plugin:timeline/remove') return { id, remove: true }
}

// Pin the first page's inclusive cursor. Never open an agent, invoke a tool,
// or keep a copy of the message bodies and tool results in the player.
export async function* historyPages(client: ClientHost, agent: HiveAgentView, signal: AbortSignal, floor = agent.cut ?? 0) {
  const remote = (client.get('remote') as { session?: SessionHistory } | undefined)?.session
  if (!remote) throw new Error('History unavailable')
  const address = agent.parentId && !agent.isLead
    ? { kind: 'subagent', parentSessionId: agent.parentId, childSessionId: agent.id, mode: 'unknown' } as const
    : { kind: 'session', sessionId: agent.id } as const
  let throughSeq: number | undefined
  let beforeSeq: number | undefined
  for (;;) {
    signal.throwIfAborted()
    const result = await remote.events({
      address, maxMessages: 32,
      ...(throughSeq === undefined ? {} : { throughSeq, beforeSeq }),
    }, signal)
    signal.throwIfAborted()
    if (!result.ok) throw new Error('History unavailable')
    const page = result.value
    throughSeq ??= page.cursor
    if (page.cursor !== throughSeq) throw new Error('History changed')
    yield page
    if (!page.hasMore) break
    const first = page.records[0]?.event.seq
    if (first === undefined || first >= (beforeSeq ?? throughSeq + 1)) throw new Error('Invalid page cursor')
    if (first <= floor) break
    beforeSeq = first
  }
}

async function readAgent(client: ClientHost, agent: HiveAgentView, signal: AbortSignal) {
  const records: FlightRecord[] = []
  for await (const page of historyPages(client, agent, signal)) {
    let state = initialHiveState(agent.cut)
    for (const { event } of page.records) {
      if (agent.isLead && event.seq >= state.cut && event.type.startsWith('plugin:timeline/')) {
        const tree = treeChangeOf(event.type, event.data)
        if (tree) records.push({ id: agent.id, event: { seq: event.seq, time: event.time, kind: 'task-tree' }, tree })
        continue
      }
      const next = applyHiveEvent(state, event)
      if (next === state) continue
      state = next
      records.push({ id: agent.id, event: next.recent.at(-1)! })
    }
  }
  return records
}

export async function readFlights(client: ClientHost, agents: HiveAgentView[], signal: AbortSignal, progress: (n: number) => void) {
  const records: FlightRecord[] = []
  let partial = false
  let count = 0
  for (const agent of agents) {
    signal.throwIfAborted()
    try {
      const rows = await readAgent(client, agent, signal)
      for (const row of rows) records.push(row)
    } catch {
      signal.throwIfAborted()
      partial = true
      for (const event of agent.recent) records.push({ id: agent.id, event })
    }
    progress(++count)
  }
  return { records, partial }
}

function blankAgent(agent: HiveAgentView): HiveAgentView {
  return {
    id: agent.id, displayName: agent.displayName, label: agent.label, code: agent.code,
    hue: agent.hue, isLead: agent.isLead, parentId: agent.parentId, updatedAt: 0,
    running: false, failed: false, tokensIn: 0, tokensOut: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, toolCalls: 0,
    toolErrors: 0, writeOps: 0, assistantMessages: 0, compactions: 0, reclaimedTokens: 0,
    files: [], messages: [], open: [], recent: [],
  }
}

function taskFrom(event: HiveEvent, previous?: HiveTaskView): HiveTaskView {
  const status = event.status ?? previous?.status ?? 'pending'
  return {
    id: event.taskId!, subject: event.subject ?? previous?.subject ?? event.taskId!,
    status, ownerName: event.ownerName, ownerId: event.ownerId, blockedBy: [],
    ready: event.ready === true, blocked: status === 'pending' && (event.blockedBy ?? 0) > 0 && !event.ready,
  }
}

// Fold boards in chronological order once so seeking backwards never
// picks up the present-day state of a tree or a team assignment.
function boardReader() {
  const trees = new Map<string, HiveTaskView[]>()
  let selected = ''
  let team: HiveTaskView[] = []
  return ({ event, tree }: FlightRecord) => {
    if (tree) {
      if (tree.remove) {
        const ids = [...trees.keys()]
        trees.delete(tree.id)
        if (selected === tree.id) selected = ids[ids.indexOf(tree.id) + 1] ?? ids.at(-2) ?? ''
      } else {
        if (tree.tasks) trees.set(tree.id, tree.tasks)
        if (trees.has(tree.id)) selected = tree.id
      }
    } else if (event.kind === 'team-task') {
      const before = team.find(task => task.id === event.taskId)
      const task = taskFrom(event, before)
      team = event.removed ? team.filter(item => item !== before)
        : before ? team.map(item => item === before ? task : item) : [...team, task]
    } else return undefined
    return team.length ? team : trees.get(selected) ?? []
  }
}

interface Beat {
  at: number
  agent: HiveAgentView
  event: HiveEvent
  tasks?: HiveTaskView[]
  child?: HiveAgentView
}

function advance(prev: SwarmSnapshot, { at, agent, event, tasks = prev.tasks, child }: Beat, t: Translate): SwarmSnapshot {
  const current = prev.agents.find(a => a.id === agent.id) ?? blankAgent(agent)
  const next = { ...current, updatedAt: event.time, lastAt: event.time, firstAt: current.firstAt ?? event.time }
  next.departure ??= at
  const totals = { ...prev.totals }
  let teamEnabled = prev.teamEnabled
  let text = ''
  let tone: Broadcast['tone'] = 'info'
  const name = next.displayName
  switch (event.kind) {
    case 'turn-start':
      next.departure = at
      next.failed = false
      next.running = true
      totals.turns++
      text = t('replay.depart', { name })
      break
    case 'turn-end':
      next.running = false
      next.open = []
      next.failed = event.reason === 'error'
      tone = next.failed ? 'error' : 'info'
      text = t(next.failed ? 'ticker.turnFailed' : 'replay.return', { agent: name })
      break
    case 'user':
      totals.userMessages++
      text = t('hud.inspector.user')
      break
    case 'step': next.running = true; totals.steps++; break
    case 'tool-start': {
      const tool = event.tool ?? 'tool'
      next.running = true
      totals.toolCalls++
      next.toolCalls++
      if (isWriteTool(tool)) {
        totals.writeOps++
        next.writeOps++
      }
      next.open = [...next.open, { callId: event.callId!, tool, time: event.time, target: event.target }]
      if (event.path !== undefined && event.fileOp !== undefined) next.files = mergeFileEvent(next.files, event)
      if (event.text !== undefined) {
        next.messages = [...next.messages, { seq: event.seq, time: event.time, ...(event.target === undefined ? {} : { to: event.target }), text: event.text }].slice(-HIVE_MESSAGES_MAX)
      }
      tone = 'tool'
      text = t('ticker.tool', { agent: name, verb: t(verbKeyOf(tool)), target: event.target ?? tool })
      break
    }
    case 'tool-end': {
      // The matching call may have been in an earlier history page.
      const call = next.open.find(open => open.callId === event.callId)
      next.open = next.open.filter(open => open.callId !== event.callId)
      if (call) event = { ...event, tool: call.tool, target: call.target, ms: Math.max(0, event.time - call.time) }
      if (event.ok === false) {
        totals.toolErrors++
        next.toolErrors++
        tone = 'error'
        text = t('ticker.toolError', { agent: name, tool: event.tool ?? 'tool' })
      } else {
        tone = 'success'
        text = t('replay.toolDone', { name, tool: event.tool ?? 'tool' })
      }
      break
    }
    case 'assistant': {
      next.running = true
      next.assistantMessages++
      totals.assistantMessages++
      next.tokensIn += event.inTokens ?? 0
      next.tokensOut += event.outTokens ?? 0
      next.cacheReadTokens += event.cacheReadTokens ?? 0
      next.cacheWriteTokens += event.cacheWriteTokens ?? 0
      next.reasoningTokens += event.reasoningTokens ?? 0
      totals.inTokens += event.inTokens ?? 0
      totals.outTokens += event.outTokens ?? 0
      totals.cacheReadTokens += event.cacheReadTokens ?? 0
      totals.cacheWriteTokens += event.cacheWriteTokens ?? 0
      totals.reasoningTokens += event.reasoningTokens ?? 0
      if (event.pressureTokens !== undefined) next.pressureTokens = event.pressureTokens
      if (event.window !== undefined) next.contextWindow = event.window
      tone = 'success'
      text = t(event.outTokens ? 'ticker.assistant' : 'ticker.assistantZero', { agent: name, honey: formatCompact(event.outTokens ?? 0) })
      break
    }
    case 'context': {
      if (event.model !== undefined) next.model = event.model
      if (event.window !== undefined) next.contextWindow = event.window
      text = t('ticker.context', { window: formatCompact(event.window ?? 0) })
      break
    }
    case 'compaction': {
      const reclaimed = Math.round(event.reclaimed ?? 0)
      totals.reclaimedTokens += reclaimed
      next.reclaimedTokens += reclaimed
      if (event.pruned !== true) {
        totals.compactions += 1
        next.compactions += 1
      }
      if (event.pressureTokens !== undefined) next.pressureTokens = event.pressureTokens
      tone = 'info'
      text = event.reclaimed === undefined ? t('amber.unknownNet')
        : t(event.pruned === true ? 'ticker.pruned' : 'ticker.compacted', { honey: formatCompact(reclaimed) })
      break
    }
    case 'team-mode': teamEnabled = !!event.enabled; break
    case 'task-tree': {
      const done = tasks.filter(task => task.status === 'completed').length
      text = t('replay.tree', { done, total: tasks.length })
      break
    }
    case 'team-task': {
      const task = tasks.find(task => task.id === event.taskId)
      if (!task || event.removed) break
      const done = task.status === 'completed'
      tone = done ? 'success' : 'info'
      text = t(done ? 'ticker.taskDone' : task.status === 'in_progress' ? 'ticker.taskStarted' : 'ticker.newTask', {
        agent: task.ownerName ?? name, subject: task.subject,
      })
      break
    }
    case 'subagent':
      if (event.name) text = t('ticker.newWorker', { name: event.name })
      break
  }
  next.recent = [...next.recent, { ...event, at }].slice(-HIVE_RECENT_MAX)
  const agents = prev.agents.includes(current) ? prev.agents.map(item => item === current ? next : item) : [...prev.agents, next]
  if (child && !agents.some(item => item.id === child.id)) agents.push(blankAgent(child))
  const scoring = isScoringKind(event.kind)
  const combo = scoring ? (prev.comboAt && event.time - prev.comboAt <= COMBO_WINDOW_MS ? prev.combo + 1 : 1) : prev.combo
  const broadcasts = text ? [...prev.broadcasts, {
    id: agent.id + '/' + event.seq, text, tone, agentId: agent.id, time: event.time,
  }].slice(-TICKER_MAX) : prev.broadcasts
  return {
    ...prev, agents, totals, tasks, teamEnabled, broadcasts, combo, observed: true,
    phase: agents.some(a => a.running) ? 'working' : tasks.length && tasks.every(task => task.status === 'completed') ? 'victory' : 'idle',
    firstAt: prev.firstAt ?? event.time, lastAt: event.time, peakAgents: agents.length,
    bestCombo: Math.max(prev.bestCombo, combo), comboAt: scoring ? event.time : prev.comboAt,
    eventTimes: [...prev.eventTimes.filter(time => event.time - time <= 60000), event.time],
  }
}

// A short pause keeps simultaneous actions legible. All accounting and combo
// windows use the original timestamps, not the compressed playback clock.
export function makeReplay(live: SwarmSnapshot, records: FlightRecord[], t: Translate, stepPause = 0) {
  const roster = new Map(live.agents.map(agent => [agent.id, agent]))
  const lead = live.agents.find(agent => agent.isLead)!
  const sorted = [...records].sort((a, b) => a.event.time - b.event.time || (a.id === b.id ? a.event.seq - b.event.seq : a.id.localeCompare(b.id)))
  let elapsed = 0
  const board = boardReader()
  const beats = sorted.map((record, index) => {
    const { id, event } = record
    const gap = index ? event.time - sorted[index - 1].event.time : 0
    if (index) elapsed += clamp(gap, event.kind === 'step' ? stepPause : event.kind === 'tool-end' ? 480 : 160, 1800)
    return {
      at: elapsed, agent: roster.get(id)!, event, tasks: board(record),
      child: event.childId ? roster.get(event.childId) : undefined,
    }
  })
  const duration = elapsed + 1800
  const empty: SwarmSnapshot = {
    sessionId: live.sessionId, title: live.title, agents: [blankAgent(lead)], totals: emptyTotals(),
    tasks: [], teamEnabled: false, phase: 'idle', combo: 0, comboAt: 0, bestCombo: 0, peakAgents: 1,
    observed: false, broadcasts: [], eventTimes: [],
  }
  // Seek from a sparse checkpoint instead of retaining a snapshot for every event.
  const checkpoints = [empty]
  let index = 0
  let snapshot = empty
  function frame(position: number) {
    if (index > 0 && beats[index - 1].at > position) {
      let checkpoint = checkpoints.length - 1
      while (checkpoint && beats[checkpoint * 128 - 1].at > position) checkpoint--
      index = checkpoint * 128
      snapshot = checkpoints[checkpoint]
    }
    while (index < beats.length && beats[index].at <= position) {
      snapshot = advance(snapshot, beats[index++], t)
      if (index % 128 === 0) checkpoints[index / 128] = snapshot
    }
    return snapshot
  }
  const bars = Array<number>(80).fill(0)
  for (const beat of beats) bars[Math.floor(beat.at / duration * bars.length)]++
  return { duration, bars, frame, length: beats.length, beats }
}

export interface PlaybackClock {
  position: number
  stamp: number
  speed: number
  playing: boolean
  duration: number
}

export function positionAt(clock: PlaybackClock, now: number) {
  const elapsed = clock.playing ? Math.max(0, now - clock.stamp) * clock.speed : 0
  return Math.min(clock.duration, clock.position + elapsed)
}
