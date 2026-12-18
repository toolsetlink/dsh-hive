import type { HiveMessage } from '../shared/hive'
import type { HiveAgentView, HiveTotals } from './model'
import { numOf, textOf, type Rec } from './utils'

/** Values the Atlas panels read from host projections (all optional: capability absent is fine). */
export interface ContextPressureValue {
  pressureTokens?: number
  projectedTokens?: number
  contextWindow?: number
}

export interface ContextBreakdownValue {
  systemTokens?: number
  toolsTokens?: number
  messageTokens?: number
}

export interface SessionStatsValue {
  turns?: number
  steps?: number
  llmMs?: number
  toolMs?: number
  ttftMs?: number
  ttftSteps?: number
  decodeMs?: number
  decodeTokens?: number
}

export interface OutlineTurn {
  turn: number
  seq: number
  prompt: string
  response: string
}

export interface GoalValue {
  goal?: {
    objective?: string
    phase?: string
    maxGoalRounds?: number
    blockedReason?: { code?: string; message?: string }
  }
  roundsStarted?: number
}

export interface AtlasProjectionValues {
  timeline?: {
    contextWindow?: number
    maxOutputTokens?: number
    current?: { system?: number; tools?: number; inject?: number; skill?: number; tool?: number; user?: number; assistant?: number; total?: number }
  }
  pressure?: ContextPressureValue
  breakdown?: ContextBreakdownValue
  stats?: SessionStatsValue
  outline?: OutlineTurn[]
  goal?: GoalValue | null
}

export interface ContextFacts {
  window?: number
  used?: number
  percent?: number
  reserve?: number
  breakdown?: { system: number; tools: number; message: number; injection?: number }
}

// The standard DSH compaction policy. Custom thresholds are not part of contextPressure.
export function estimatedReserve(window?: number, maxOutput?: number) {
  if (!window || maxOutput === undefined || !Number.isFinite(maxOutput) || maxOutput < 0) return undefined
  const limit = Math.min(Math.floor(window * 0.8), window - maxOutput - 65536)
  return limit > 0 ? window - limit : undefined
}

function pos(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

export function contextFactsOf(agent: HiveAgentView, projections: AtlasProjectionValues, projectedAgentId?: string): ContextFacts {
  const detailed = projectedAgentId !== undefined && projectedAgentId === agent.id
  const pressure = detailed ? projections.pressure : undefined
  const breakdown = detailed ? projections.breakdown : undefined
  const timeline = detailed ? projections.timeline : undefined
  const current = timeline?.current
  const window = pos(pressure?.contextWindow) ?? agent.contextWindow ?? pos(timeline?.contextWindow)
  const used = pos(pressure?.projectedTokens) ?? pos(pressure?.pressureTokens) ?? agent.pressureTokens ?? pos(current?.total)
  const percent = window !== undefined && window > 0 && used !== undefined ? used / window * 100 : undefined
  const facts: ContextFacts = {
    ...(window === undefined ? {} : { window }),
    ...(used === undefined ? {} : { used }),
    ...(percent === undefined ? {} : { percent }),
  }
  if (breakdown !== undefined) {
    const system = pos(breakdown.systemTokens)
    const tools = pos(breakdown.toolsTokens)
    const message = pos(breakdown.messageTokens)
    if (system !== undefined && tools !== undefined && message !== undefined && system + tools + message > 0) {
      facts.breakdown = { system, tools, message }
    }
  }
  if (current && used !== undefined) {
    const system = pos(current.system)
    const tools = pos(current.tools)
    const total = pos(current.total)
    if (!facts.breakdown && system !== undefined && tools !== undefined && total !== undefined && total > 0) {
      facts.breakdown = { system, tools, message: Math.max(0, total - system - tools) }
    }
    const injected = (pos(current.inject) ?? 0) + (pos(current.skill) ?? 0)
    const messages = injected + (pos(current.user) ?? 0) + (pos(current.assistant) ?? 0) + (pos(current.tool) ?? 0)
    if (facts.breakdown && messages > 0 && current.inject !== undefined) {
      facts.breakdown.injection = Math.round(facts.breakdown.message * injected / messages)
    }
  }
  const reserve = estimatedReserve(window, timeline?.maxOutputTokens)
  if (reserve !== undefined) facts.reserve = reserve
  return facts
}

/** Share of prompt-side input served from cache. Undefined when the provider reported nothing. */
export function cacheHitPercentOf(uncached: number, read: number, write: number): number | undefined {
  const total = uncached + read + write
  if (total <= 0) return undefined
  return read / total * 100
}

export function cacheHitPercentOfTotals(totals: HiveTotals): number | undefined {
  return cacheHitPercentOf(totals.inTokens, totals.cacheReadTokens, totals.cacheWriteTokens)
}

export function cacheHitPercentOfAgent(agent: HiveAgentView): number | undefined {
  return cacheHitPercentOf(agent.tokensIn, agent.cacheReadTokens, agent.cacheWriteTokens)
}

const VERB_ARCHETYPE: Record<string, string> = {
  'verb.build': 'builder',
  'verb.scout': 'scout',
  'verb.read': 'forager',
  'verb.run': 'worker',
  'verb.organize': 'envoy',
  'verb.study': 'scholar',
  'verb.voyage': 'voyager',
  'verb.present': 'presenter',
  'verb.cua': 'pilot',
  'verb.plot': 'planner',
}

/**
 * A playful role grown from the agent's observed tool mix. This is a client
 * derivation over the recent event ring, not a stored profile.
 */
export function archetypeKeyOf(agent: HiveAgentView): string {
  const counts = new Map<string, number>()
  for (const event of agent.recent) {
    if (event.kind !== 'tool-start' || event.tool === undefined) continue
    const key = toolArchetypeOf(event.tool)
    if (key !== undefined) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  let best = ''
  let bestCount = 0
  for (const [key, count] of counts) {
    if (count > bestCount) {
      best = key
      bestCount = count
    }
  }
  return best === '' ? 'garden' : best
}

function toolArchetypeOf(tool: string): string | undefined {
  const t = tool.toLowerCase()
  // Classify with the same buckets the HUD verbs use.
  if (/^(read|read_image|read_file|view|cat)\b/.test(t)) return 'forager'
  if (/^(grep|glob|search|find|ls|list|web_search)/.test(t)) return 'scout'
  if (/^(bash|shell|terminal|run_code|exec|command|subprocess)/.test(t)) return 'worker'
  if (/(write|edit|apply_patch|patch|str_replace|create)/.test(t)) return 'builder'
  if (/^(web|fetch|http|curl|web_fetch)/.test(t)) return 'voyager'
  if (/^(cua|computer_use)/.test(t)) return 'pilot'
  if (/^timeline_/.test(t)) return 'planner'
  if (/^(team_|send_message|wait_agent|list_agents)/.test(t)) return 'envoy'
  if (/^skill\b/.test(t)) return 'scholar'
  if (/^(present|document_)/.test(t)) return 'presenter'
  return undefined
}

export interface FamilyFile {
  path: string
  name: string
  reads: number
  writes: number
  lastAt: number
  agents: string[]
}

export function familyFilesOf(agents: readonly HiveAgentView[]): FamilyFile[] {
  const byPath = new Map<string, FamilyFile>()
  for (const agent of agents) {
    for (const file of agent.files) {
      const existing = byPath.get(file.path)
      if (existing === undefined) {
        byPath.set(file.path, {
          path: file.path,
          name: file.name,
          reads: file.reads,
          writes: file.writes,
          lastAt: file.lastAt,
          agents: [agent.id],
        })
      } else {
        existing.reads += file.reads
        existing.writes += file.writes
        existing.lastAt = Math.max(existing.lastAt, file.lastAt)
        if (!existing.agents.includes(agent.id)) existing.agents.push(agent.id)
      }
    }
  }
  return [...byPath.values()].sort((a, b) => (b.reads + b.writes * 2) - (a.reads + a.writes * 2) || b.lastAt - a.lastAt)
}

export interface FamilyMessage extends HiveMessage {
  from: string
  fromId: string
}

export function familyMessagesOf(agents: readonly HiveAgentView[]): FamilyMessage[] {
  const out: FamilyMessage[] = []
  for (const agent of agents) {
    for (const message of agent.messages) {
      out.push({ ...message, from: agent.displayName, fromId: agent.id })
    }
  }
  return out.sort((a, b) => b.time - a.time || b.seq - a.seq)
}

export interface LineageNode {
  agent: HiveAgentView
  depth: number
  children: LineageNode[]
}

export function lineageOf(agents: readonly HiveAgentView[], rootId: string): LineageNode | null {
  const byId = new Map(agents.map(agent => [agent.id, agent]))
  const children = new Map<string, HiveAgentView[]>()
  for (const agent of agents) {
    if (agent.parentId === undefined || !byId.has(agent.parentId) || agent.parentId === agent.id) continue
    const list = children.get(agent.parentId) ?? []
    list.push(agent)
    children.set(agent.parentId, list)
  }
  function build(agent: HiveAgentView, depth: number, seen: Set<string>): LineageNode {
    seen.add(agent.id)
    const kids = (children.get(agent.id) ?? [])
      .filter(child => !seen.has(child.id))
      .map(child => build(child, depth + 1, seen))
    return { agent, depth, children: kids }
  }
  const root = byId.get(rootId)
  if (root === undefined) {
    const first = agents[0]
    return first === undefined ? null : build(first, 0, new Set())
  }
  return build(root, 0, new Set())
}

export function flattenLineage(node: LineageNode | null): LineageNode[] {
  if (node === null) return []
  const out: LineageNode[] = []
  const walk = (current: LineageNode): void => {
    out.push(current)
    for (const child of current.children) walk(child)
  }
  walk(node)
  return out
}

export function compactionEventsOf(agents: readonly HiveAgentView[]): Array<{ agent: HiveAgentView; seq: number; time: number; reclaimed: number; pruned: boolean }> {
  const out: Array<{ agent: HiveAgentView; seq: number; time: number; reclaimed: number; pruned: boolean }> = []
  for (const agent of agents) {
    for (const event of agent.recent) {
      if (event.kind !== 'compaction') continue
      out.push({ agent, seq: event.seq, time: event.time, reclaimed: Math.round(numOf(event.reclaimed)), pruned: event.pruned === true })
    }
  }
  return out.sort((a, b) => b.time - a.time || b.seq - a.seq)
}

/** Pressure samples from the recent ring, oldest first, for a tiny context sparkline. */
export function pressureSeriesOf(agent: HiveAgentView | undefined): Array<{ seq: number; time: number; pressure: number; window?: number }> {
  if (agent === undefined) return []
  const out: Array<{ seq: number; time: number; pressure: number; window?: number }> = []
  for (const event of agent.recent) {
    if (event.pressureTokens === undefined) continue
    out.push({ seq: event.seq, time: event.time, pressure: event.pressureTokens, ...(event.window === undefined ? {} : { window: event.window }) })
  }
  return out
}

export function readOutline(value: unknown): OutlineTurn[] {
  if (!Array.isArray(value)) return []
  const out: OutlineTurn[] = []
  for (const item of value) {
    const rec = item !== null && typeof item === 'object' && !Array.isArray(item) ? item as Rec : null
    if (rec === null) continue
    const turn = numOf(rec.turn)
    const seq = numOf(rec.seq)
    const prompt = textOf(rec.prompt) ?? ''
    const response = textOf(rec.response) ?? ''
    out.push({ turn, seq, prompt, response })
  }
  return out
}
