import {
  HIVE_FILES_MAX,
  HIVE_INFLIGHT_MAX,
  HIVE_MESSAGES_MAX,
  HIVE_RECENT_MAX,
  emptyHiveCounts,
  type HiveCounts,
  type HiveEvent,
  type HiveEventKind,
  type HiveFileStat,
  type HiveMessage,
  type HiveOpenCall,
  type HiveState,
  type HiveTaskStatus,
} from './hive'

const TARGET_MAX = 56
const TASK_SUBJECT_MAX = 56
const TOOL_NAME_MAX = 48
const PATH_MAX = 120
const FILE_NAME_MAX = 40
const MESSAGE_PREVIEW_MAX = 120

const WRITE_TOOL = /(^|[:_-])(write|edit|apply_patch|replace|create)([_-]|$)|str_replace_editor|apply_patch|write_file|edit_file/i
const READ_TOOL = /^(read|read_image|read_file|view|cat)([_.:-]|$)/i
const MESSAGE_TOOL = /send_message|team_message|send_to_agent/i

export function initialHiveState(inheritedEventCount: unknown): HiveState {
  const cut = typeof inheritedEventCount === 'number' && Number.isFinite(inheritedEventCount) && inheritedEventCount > 0
    ? Math.floor(inheritedEventCount)
    : 0
  return { cut, counts: emptyHiveCounts(), inFlight: {}, recent: [], files: [], messages: [] }
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function finiteOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

function clip(value: string, max: number): string {
  const flat = value.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

function basenameOf(value: string): string {
  const flat = value.replace(/\\/g, '/').replace(/\/+$/, '')
  const name = flat.slice(flat.lastIndexOf('/') + 1)
  return name === '' ? value : name
}

/** Turn a tool call's raw arguments into a short, safe hint of what it is working on. */
export function toolTargetOf(tool: string, rawArguments: unknown): string | undefined {
  if (typeof rawArguments !== 'string' || rawArguments.trim() === '') return undefined
  let args: Record<string, unknown> | null = null
  try {
    args = recordOf(JSON.parse(rawArguments))
  } catch {
    return undefined
  }
  if (args === null) return undefined
  for (const key of ['file_path', 'filePath', 'path', 'target_file', 'targetFile', 'filename', 'file']) {
    const value = textOf(args[key])
    if (value !== undefined) return clip(basenameOf(value), TARGET_MAX)
  }
  for (const key of ['command', 'cmd', 'script']) {
    const value = textOf(args[key])
    if (value !== undefined) {
      const firstLine = value.split(/[\r\n]/)[0]?.trim() ?? ''
      return firstLine === '' ? undefined : clip(firstLine, TARGET_MAX)
    }
  }
  for (const key of ['pattern', 'query', 'url', 'search', 'prompt', 'description', 'subject']) {
    const value = textOf(args[key])
    if (value !== undefined) return clip(value, TARGET_MAX)
  }
  return undefined
}

export function isWriteTool(tool: string): boolean {
  return WRITE_TOOL.test(tool)
}

export function isReadTool(tool: string): boolean {
  return READ_TOOL.test(tool) && !isWriteTool(tool)
}

function parsedArgs(rawArguments: unknown): Record<string, unknown> | null {
  if (typeof rawArguments !== 'string' || rawArguments.trim() === '') return null
  try {
    return recordOf(JSON.parse(rawArguments))
  } catch {
    return null
  }
}

/** The file a tool call is aimed at, keeping more of the path than the HUD hint. */
function filePathOf(args: Record<string, unknown>): string | undefined {
  for (const key of ['file_path', 'filePath', 'path', 'target_file', 'targetFile', 'filename', 'file']) {
    const value = textOf(args[key])
    if (value !== undefined) return clip(value, PATH_MAX)
  }
  return undefined
}

function messagePreviewOf(args: Record<string, unknown>): { peer?: string; text?: string } {
  const peer = textOf(args.agent) ?? textOf(args.to) ?? textOf(args.recipient) ?? textOf(args.target)
  const text = textOf(args.message) ?? textOf(args.text)
  return {
    ...(peer === undefined ? {} : { peer: clip(peer, 48) }),
    ...(text === undefined ? {} : { text: clip(text, MESSAGE_PREVIEW_MAX) }),
  }
}

/**
 * Fold one read/write hint into the bounded file ledger. The most active
 * files win when the ledger is full; insertion order stays chronological.
 */
function mergeFile(
  files: readonly HiveFileStat[],
  path: string,
  op: 'read' | 'write',
  time: number,
): HiveFileStat[] {
  const existing = files.find(file => file.path === path)
  const next: HiveFileStat = existing === undefined
    ? { path, name: clip(basenameOf(path), FILE_NAME_MAX), reads: op === 'read' ? 1 : 0, writes: op === 'write' ? 1 : 0, lastAt: time }
    : {
        ...existing,
        reads: existing.reads + (op === 'read' ? 1 : 0),
        writes: existing.writes + (op === 'write' ? 1 : 0),
        lastAt: time,
      }
  const merged = existing === undefined ? [...files, next] : files.map(file => file === existing ? next : file)
  if (merged.length <= HIVE_FILES_MAX) return merged
  const ranked = [...merged].sort((a, b) => (b.reads + b.writes * 2) - (a.reads + a.writes * 2) || b.lastAt - a.lastAt)
  const keep = new Set(ranked.slice(0, HIVE_FILES_MAX))
  return merged.filter(file => keep.has(file))
}

export function mergeFileEvent(
  files: readonly HiveFileStat[],
  event: Pick<HiveEvent, 'path' | 'fileOp' | 'time'>,
): HiveFileStat[] {
  if (event.path === undefined || event.fileOp === undefined) return files as HiveFileStat[]
  return mergeFile(files, event.path, event.fileOp, event.time)
}

function appendRecent(recent: readonly HiveEvent[], event: HiveEvent): HiveEvent[] {
  const overflow = recent.length - (HIVE_RECENT_MAX - 1)
  return overflow > 0 ? [...recent.slice(overflow), event] : [...recent, event]
}

function eventOf(seq: number, time: number, kind: HiveEventKind, fields: Omit<HiveEvent, 'seq' | 'time' | 'kind'> = {}): HiveEvent {
  const event: HiveEvent = { seq, time, kind, ...fields }
  for (const key of Object.keys(event) as (keyof HiveEvent)[]) {
    if (event[key] === undefined) delete event[key]
  }
  return event
}

function boundedInFlight(inFlight: Record<string, HiveOpenCall>): Record<string, HiveOpenCall> {
  const keys = Object.keys(inFlight)
  if (keys.length <= HIVE_INFLIGHT_MAX) return inFlight
  let oldestKey = ''
  let oldestTime = Number.POSITIVE_INFINITY
  for (const key of keys) {
    const entry = inFlight[key]
    if (entry !== undefined && entry.time < oldestTime) {
      oldestTime = entry.time
      oldestKey = key
    }
  }
  if (oldestKey === '') return inFlight
  const copy = { ...inFlight }
  delete copy[oldestKey]
  return copy
}

function toolNameOf(value: unknown): string {
  const raw = textOf(value) ?? 'tool'
  return raw.length > TOOL_NAME_MAX ? raw.slice(0, TOOL_NAME_MAX) : raw
}

/**
 * Pure projection fold. Returns the same state reference for every ignored or
 * inherited event so the projection registry performs zero downstream work.
 */
export function applyHiveEvent(state: HiveState, rawEvent: unknown): HiveState {
  const event = recordOf(rawEvent)
  if (event === null) return state
  const seq = finiteOf(event.seq)
  const time = finiteOf(event.time)
  const type = textOf(event.type)
  if (seq === undefined || time === undefined || type === undefined) return state
  if (seq < state.cut) return state
  const data = recordOf(event.data) ?? {}
  const base: Omit<HiveState, 'recent'> = {
    ...state,
    firstAt: state.firstAt ?? time,
    lastAt: time,
  }
  let entry: HiveEvent | null = null
  let counts: HiveCounts | null = null
  let inFlight = state.inFlight

  switch (type) {
    case 'turn/start': {
      base.departure = time
      counts = { ...state.counts, turns: state.counts.turns + 1 }
      entry = eventOf(seq, time, 'turn-start')
      break
    }
    case 'turn/end': {
      const reason = recordOf(data.reason)?.kind
      entry = eventOf(seq, time, 'turn-end', textOf(reason) === undefined ? {} : { reason: clip(String(reason), 24) })
      break
    }
    case 'step/start': {
      counts = { ...state.counts, steps: state.counts.steps + 1 }
      entry = eventOf(seq, time, 'step')
      break
    }
    case 'user/message': {
      counts = { ...state.counts, userMessages: state.counts.userMessages + 1 }
      entry = eventOf(seq, time, 'user')
      break
    }
    case 'assistant/message': {
      const usage = recordOf(data.usage) ?? {}
      const input = finiteOf(usage.inputTokens) ?? 0
      const output = finiteOf(usage.outputTokens) ?? 0
      counts = {
        ...state.counts,
        assistantMessages: state.counts.assistantMessages + 1,
        inTokens: state.counts.inTokens + input,
        outTokens: state.counts.outTokens + output,
        cacheReadTokens: state.counts.cacheReadTokens + (finiteOf(usage.cacheReadTokens) ?? 0),
        cacheWriteTokens: state.counts.cacheWriteTokens + (finiteOf(usage.cacheWriteTokens) ?? 0),
        reasoningTokens: state.counts.reasoningTokens + (finiteOf(usage.reasoningTokens) ?? 0),
      }
      const reported = recordOf(data.usage) !== null
      const pressure = input + (finiteOf(usage.cacheReadTokens) ?? 0) + (finiteOf(usage.cacheWriteTokens) ?? 0)
      if (reported) base.pressureTokens = pressure
      entry = eventOf(seq, time, 'assistant', {
        ...(input > 0 ? { inTokens: Math.round(input) } : {}),
        cacheReadTokens: finiteOf(usage.cacheReadTokens),
        cacheWriteTokens: finiteOf(usage.cacheWriteTokens),
        reasoningTokens: finiteOf(usage.reasoningTokens),
        ...(output > 0 ? { outTokens: Math.round(output) } : {}),
        ...(reported ? { pressureTokens: pressure } : {}),
        ...(base.contextWindow === undefined ? {} : { window: base.contextWindow }),
      })
      break
    }
    case 'request/context': {
      const nextModel = textOf(data.model)
      const window = finiteOf(data.contextWindow)
      if (nextModel === undefined && window === undefined) return state
      if (nextModel !== undefined) base.model = nextModel
      if (window !== undefined) base.contextWindow = window
      entry = eventOf(seq, time, 'context', {
        ...(nextModel === undefined ? {} : { model: nextModel }),
        ...(window === undefined ? {} : { window }),
      })
      break
    }
    case 'compaction/summary':
    case 'compaction/prune': {
      const reclaimed = finiteOf(data.shadowedTokenCount) ?? 0
      const pruned = type === 'compaction/prune'
      counts = {
        ...state.counts,
        ...(pruned ? {} : { compactions: state.counts.compactions + 1 }),
        reclaimedTokens: state.counts.reclaimedTokens + reclaimed,
      }
      const pressure = state.pressureTokens === undefined ? undefined : Math.max(0, state.pressureTokens - reclaimed)
      if (pressure !== undefined) base.pressureTokens = pressure
      entry = eventOf(seq, time, 'compaction', {
        reclaimed,
        ...(pruned ? { pruned: true } : {}),
        ...(pressure === undefined ? {} : { pressureTokens: pressure }),
        ...(base.contextWindow === undefined ? {} : { window: base.contextWindow }),
      })
      break
    }
    case 'tool/call': {
      const tool = toolNameOf(data.name)
      const callId = textOf(data.callId) ?? `seq-${seq}`
      let target = toolTargetOf(tool, data.arguments)
      const args = parsedArgs(data.arguments)
      const message = args === null || !MESSAGE_TOOL.test(tool) ? undefined : messagePreviewOf(args)
      if (message?.peer !== undefined && target === undefined) target = message.peer
      if (message !== undefined) {
        const nextMessage: HiveMessage = {
          seq,
          time,
          ...(message.peer === undefined ? {} : { to: message.peer }),
          ...(message.text === undefined ? {} : { text: message.text }),
        }
        base.messages = [...state.messages, nextMessage].slice(-HIVE_MESSAGES_MAX)
      }
      const filePath = args === null ? undefined : filePathOf(args)
      const fileOp = filePath === undefined ? undefined : isWriteTool(tool) ? 'write' as const : isReadTool(tool) ? 'read' as const : undefined
      if (filePath !== undefined && fileOp !== undefined) {
        base.files = mergeFile(state.files, filePath, fileOp, time)
      }
      const opens = { ...state.inFlight }
      delete opens[callId]
      opens[callId] = { callId, time, tool, ...(target === undefined ? {} : { target }) }
      inFlight = boundedInFlight(opens)
      counts = {
        ...state.counts,
        toolCalls: state.counts.toolCalls + 1,
        ...(isWriteTool(tool) ? { writeOps: state.counts.writeOps + 1 } : {}),
      }
      entry = eventOf(seq, time, 'tool-start', {
        tool,
        callId,
        ...(target === undefined ? {} : { target }),
        ...(message?.text === undefined ? {} : { text: message.text }),
        ...(filePath === undefined || fileOp === undefined ? {} : { path: filePath, fileOp }),
      })
      break
    }
    case 'tool/result': {
      const message = recordOf(data.message) ?? {}
      const callId = textOf(message.toolCallId) ?? textOf(data.callId) ?? `seq-${seq}`
      const open = state.inFlight[callId]
      const error = data.error !== undefined || message.isError === true
      const errorInfo = recordOf(data.error)
      const opens = { ...state.inFlight }
      delete opens[callId]
      inFlight = opens
      counts = { ...state.counts, ...(error ? { toolErrors: state.counts.toolErrors + 1 } : {}) }
      entry = eventOf(seq, time, 'tool-end', {
        ...(open === undefined ? {} : { tool: open.tool, ...(open.target === undefined ? {} : { target: open.target }) }),
        callId,
        ok: !error,
        ...(open === undefined ? {} : { ms: Math.max(0, time - open.time) }),
        ...(error
          ? { error: clip(textOf(errorInfo?.name) ?? textOf(errorInfo?.code) ?? 'tool_error', 32) }
          : {}),
      })
      break
    }
    case 'team/mode': {
      const enabled = data.enabled === true
      entry = eventOf(seq, time, 'team-mode', { enabled })
      break
    }
    case 'team/member': {
      const member = recordOf(data.member) ?? {}
      const name = textOf(member.name)
      const role = textOf(member.role)
      const phase = textOf(member.phase)
      if (name === undefined && textOf(member.id) === undefined) break
      entry = eventOf(seq, time, 'team-member', {
        childId: textOf(member.id),
        ...(name === undefined ? {} : { name: clip(name, 40) }),
        ...(role === undefined ? {} : { role: clip(role, 24) }),
        ...(phase === undefined ? {} : { phase: clip(phase, 24) }),
      })
      break
    }
    case 'team/task': {
      const task = recordOf(data.task) ?? {}
      const id = textOf(task.id)
      const subject = textOf(task.subject)
      if (id === undefined) break
      const rawStatus = textOf(task.status)
      const status: HiveTaskStatus | undefined = rawStatus === 'pending' || rawStatus === 'in_progress' || rawStatus === 'completed'
        ? rawStatus
        : undefined
      const owner = textOf(task.ownerName)
      entry = eventOf(seq, time, 'team-task', {
        taskId: clip(id, 64),
        ...(rawStatus === 'deleted' ? { removed: true } : {}),
        ownerId: textOf(task.ownerId),
        ...(subject === undefined ? {} : { subject: clip(subject, TASK_SUBJECT_MAX) }),
        ...(status === undefined ? {} : { status }),
        ...(owner === undefined ? {} : { ownerName: clip(owner, 40) }),
        ...(Array.isArray(task.blockedBy) ? { blockedBy: task.blockedBy.length } : {}),
        ...(typeof task.ready === 'boolean' ? { ready: task.ready } : {}),
      })
      break
    }
    case 'subagent/catalog': {
      const childId = textOf(data.childId)
      if (childId === undefined) break
      const name = textOf(data.name)
      const label = textOf(data.label)
      entry = eventOf(seq, time, 'subagent', {
        childId,
        ...(name === undefined ? {} : { name: clip(name, 40) }),
        ...(label === undefined ? {} : { label: clip(label, 40) }),
      })
      break
    }
    default:
      return state
  }

  if (entry === null) return state
  return {
    ...base,
    counts: counts ?? state.counts,
    inFlight,
    recent: appendRecent(state.recent, entry),
  }
}
