export const HIVE_PROJECTION_KEY = 'hive'

export const HIVE_VIEW_VERSION = 2

export const HIVE_RECENT_MAX = 32

export const HIVE_INFLIGHT_MAX = 64

export const HIVE_FILES_MAX = 24

export const HIVE_MESSAGES_MAX = 12

export type HiveTaskStatus = 'pending' | 'in_progress' | 'completed'

export type HiveEventKind =
  | 'turn-start'
  | 'turn-end'
  | 'step'
  | 'user'
  | 'assistant'
  | 'tool-start'
  | 'tool-end'
  | 'team-mode'
  | 'team-member'
  | 'team-task'
  | 'task-tree'
  | 'subagent'
  | 'context'
  | 'surface'
  | 'compaction'

export interface HiveCounts {
  inTokens: number
  outTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  reasoningTokens: number
  toolCalls: number
  toolErrors: number
  assistantMessages: number
  userMessages: number
  steps: number
  turns: number
  writeOps: number
  compactions: number
  reclaimedTokens: number
}

/** One file the hive has touched, folded from tool arguments. */
export interface HiveFileStat {
  path: string
  name: string
  reads: number
  writes: number
  lastAt: number
}

/** One inter-agent message the hive has observed. */
export interface HiveMessage {
  seq: number
  time: number
  to?: string
  text?: string
}

export interface HiveEvent {
  seq: number
  time: number
  kind: HiveEventKind
  tool?: string
  target?: string
  callId?: string
  ok?: boolean
  ms?: number
  outTokens?: number
  inTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  reasoningTokens?: number
  error?: string
  reason?: string
  enabled?: boolean
  taskId?: string
  removed?: boolean
  subject?: string
  status?: HiveTaskStatus
  ownerId?: string
  ownerName?: string
  blockedBy?: number
  ready?: boolean
  childId?: string
  name?: string
  label?: string
  role?: string
  phase?: string
  /** Context window size advertised for the route at this moment. */
  window?: number
  /** Provider-reported prompt size (uncached input + cache traffic). */
  pressureTokens?: number
  /** Model id of the route that produced this event. */
  model?: string
  /** Heuristic tokens reclaimed by a compaction or prune. */
  reclaimed?: number
  /** Whether a compaction event was a model-free prune. */
  pruned?: boolean
  /** File path touched by a tool call (bounded). */
  path?: string
  /** Whether the touched file was read or written. */
  fileOp?: 'read' | 'write'
  /** Short preview of an inter-agent message. */
  text?: string
}

export interface HiveOpenCall {
  callId: string
  time: number
  tool: string
  target?: string
}

export interface HiveView {
  v: number
  cut: number
  departure?: number
  firstAt?: number
  lastAt?: number
  counts: HiveCounts
  open: HiveOpenCall[]
  recent: HiveEvent[]
  contextWindow?: number
  pressureTokens?: number
  model?: string
  files: HiveFileStat[]
  messages: HiveMessage[]
}

export interface HiveState {
  cut: number
  departure?: number
  firstAt?: number
  lastAt?: number
  counts: HiveCounts
  inFlight: Record<string, HiveOpenCall>
  recent: HiveEvent[]
  contextWindow?: number
  pressureTokens?: number
  model?: string
  files: HiveFileStat[]
  messages: HiveMessage[]
}

export function emptyHiveCounts(): HiveCounts {
  return {
    inTokens: 0,
    outTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    toolCalls: 0,
    toolErrors: 0,
    assistantMessages: 0,
    userMessages: 0,
    steps: 0,
    turns: 0,
    writeOps: 0,
    compactions: 0,
    reclaimedTokens: 0,
  }
}
