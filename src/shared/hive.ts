export const HIVE_PROJECTION_KEY = 'hive'

export const HIVE_VIEW_VERSION = 1

export const HIVE_RECENT_MAX = 32

export const HIVE_INFLIGHT_MAX = 64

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
}

export interface HiveState {
  cut: number
  departure?: number
  firstAt?: number
  lastAt?: number
  counts: HiveCounts
  inFlight: Record<string, HiveOpenCall>
  recent: HiveEvent[]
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
  }
}
