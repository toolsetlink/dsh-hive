import { z } from 'zod'
import { HIVE_VIEW_VERSION, type HiveState, type HiveView } from '../shared/hive'
import { applyHiveEvent, initialHiveState } from '../shared/fold'
export { applyHiveEvent, initialHiveState, isWriteTool, toolTargetOf } from '../shared/fold'

const hiveEventSchema = z.object({
  seq: z.number().int().nonnegative(),
  time: z.number().nonnegative(),
  kind: z.string(),
  tool: z.string().optional(),
  target: z.string().optional(),
  callId: z.string().optional(),
  ok: z.boolean().optional(),
  ms: z.number().nonnegative().optional(),
  outTokens: z.number().int().nonnegative().optional(),
  inTokens: z.number().int().nonnegative().optional(),
  error: z.string().optional(),
  reason: z.string().optional(),
  enabled: z.boolean().optional(),
  taskId: z.string().optional(),
  subject: z.string().optional(),
  status: z.enum(['pending', 'in_progress', 'completed']).optional(),
  ownerName: z.string().optional(),
  blockedBy: z.number().int().nonnegative().optional(),
  ready: z.boolean().optional(),
  childId: z.string().optional(),
  name: z.string().optional(),
  label: z.string().optional(),
  role: z.string().optional(),
  phase: z.string().optional(),
  window: z.number().int().positive().optional(),
  pressureTokens: z.number().int().nonnegative().optional(),
  model: z.string().optional(),
  reclaimed: z.number().int().nonnegative().optional(),
  pruned: z.boolean().optional(),
  path: z.string().optional(),
  fileOp: z.enum(['read', 'write']).optional(),
  text: z.string().optional(),
}).passthrough()

const countsSchema = z.object({
  inTokens: z.number().int().nonnegative(),
  outTokens: z.number().int().nonnegative(),
  cacheReadTokens: z.number().int().nonnegative(),
  cacheWriteTokens: z.number().int().nonnegative(),
  reasoningTokens: z.number().int().nonnegative(),
  toolCalls: z.number().int().nonnegative(),
  toolErrors: z.number().int().nonnegative(),
  assistantMessages: z.number().int().nonnegative(),
  userMessages: z.number().int().nonnegative(),
  steps: z.number().int().nonnegative(),
  turns: z.number().int().nonnegative(),
  writeOps: z.number().int().nonnegative(),
  compactions: z.number().int().nonnegative(),
  reclaimedTokens: z.number().int().nonnegative(),
}).passthrough()

const openCallSchema = z.object({
  callId: z.string(),
  time: z.number().nonnegative(),
  tool: z.string(),
  target: z.string().optional(),
}).passthrough()

const fileSchema = z.object({
  path: z.string(),
  name: z.string(),
  reads: z.number().int().nonnegative(),
  writes: z.number().int().nonnegative(),
  lastAt: z.number().nonnegative(),
}).passthrough()

const messageSchema = z.object({
  seq: z.number().int().nonnegative(),
  time: z.number().nonnegative(),
  to: z.string().optional(),
  text: z.string().optional(),
}).passthrough()

export const hiveStateSchema = z.object({
  cut: z.number().int().nonnegative(),
  departure: z.number().optional(),
  firstAt: z.number().nonnegative().optional(),
  lastAt: z.number().nonnegative().optional(),
  counts: countsSchema,
  inFlight: z.record(z.string(), openCallSchema),
  recent: z.array(hiveEventSchema),
  contextWindow: z.number().int().positive().optional(),
  pressureTokens: z.number().int().nonnegative().optional(),
  model: z.string().optional(),
  files: z.array(fileSchema),
  messages: z.array(messageSchema),
}).passthrough()

export const hiveViewSchema = z.object({
  v: z.number().int(),
  cut: z.number().int().nonnegative(),
  departure: z.number().optional(),
  firstAt: z.number().nonnegative().optional(),
  lastAt: z.number().nonnegative().optional(),
  counts: countsSchema,
  open: z.array(openCallSchema),
  recent: z.array(hiveEventSchema),
  contextWindow: z.number().int().positive().optional(),
  pressureTokens: z.number().int().nonnegative().optional(),
  model: z.string().optional(),
  files: z.array(fileSchema),
  messages: z.array(messageSchema),
}).passthrough()

export function hiveViewOf(state: HiveState): HiveView {
  return {
    v: HIVE_VIEW_VERSION,
    cut: state.cut,
    ...(state.departure === undefined ? {} : { departure: state.departure }),
    ...(state.firstAt === undefined ? {} : { firstAt: state.firstAt }),
    ...(state.lastAt === undefined ? {} : { lastAt: state.lastAt }),
    counts: state.counts,
    open: Object.values(state.inFlight).sort((a, b) => a.time - b.time),
    recent: state.recent,
    ...(state.contextWindow === undefined ? {} : { contextWindow: state.contextWindow }),
    ...(state.pressureTokens === undefined ? {} : { pressureTokens: state.pressureTokens }),
    ...(state.model === undefined ? {} : { model: state.model }),
    files: state.files,
    messages: state.messages,
  }
}

export const hiveProjectionDefinition = {
  key: 'hive',
  stateVersion: 2,
  stateSchema: hiveStateSchema,
  init: (_header: unknown, inheritedEventCount: unknown) => initialHiveState(inheritedEventCount),
  apply: applyHiveEvent,
  wire: {
    viewSchema: hiveViewSchema,
    view: hiveViewOf,
  },
} as const
