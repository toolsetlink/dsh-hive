import type { HiveCounts, HiveEvent, HiveFileStat, HiveMessage, HiveOpenCall } from '../shared/hive'
import { asRecord, callsignCode, numOf, shortHash, textOf, truncate, type Rec } from './utils'

export type Translate = (key: string, params?: Record<string, string | number>) => string

export interface HiveAgentView {
  id: string
  displayName: string
  label?: string
  isLead: boolean
  running: boolean
  failed: boolean
  teamPhase?: string
  parentId?: string
  model?: string
  hue: number
  code: string
  tokensIn: number
  tokensOut: number
  cacheReadTokens: number
  cacheWriteTokens: number
  reasoningTokens: number
  toolCalls: number
  toolErrors: number
  writeOps: number
  assistantMessages: number
  compactions: number
  reclaimedTokens: number
  contextWindow?: number
  pressureTokens?: number
  files: HiveFileStat[]
  messages: HiveMessage[]
  open: HiveOpenCall[]
  recent: (HiveEvent & { at?: number })[]
  cut?: number
  departure?: number
  firstAt?: number
  lastAt?: number
  updatedAt: number
}

export interface HiveTaskView {
  id: string
  subject: string
  status: 'pending' | 'in_progress' | 'completed'
  ownerId?: string
  ownerName?: string
  blockedBy: string[]
  ready: boolean
  blocked: boolean
}

export interface HiveTotals {
  inTokens: number
  outTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  reasoningTokens: number
  toolCalls: number
  toolErrors: number
  writeOps: number
  assistantMessages: number
  userMessages: number
  turns: number
  steps: number
  compactions: number
  reclaimedTokens: number
}

export interface FamilyView {
  sessionId: string
  rootId: string
  title: string
  teamEnabled: boolean
  agents: HiveAgentView[]
  tasks: HiveTaskView[]
  totals: HiveTotals
  firstAt?: number
  lastAt?: number
}

export interface Broadcast {
  id: string
  time: number
  text: string
  tone: 'info' | 'tool' | 'success' | 'warn' | 'error' | 'epic'
  agentId?: string
}

export type HivePhase = 'idle' | 'working' | 'victory'

export interface SwarmSnapshot {
  sessionId: string
  title: string
  phase: HivePhase
  agents: HiveAgentView[]
  tasks: HiveTaskView[]
  teamEnabled: boolean
  totals: HiveTotals
  combo: number
  comboAt: number
  bestCombo: number
  peakAgents: number
  observed: boolean
  broadcasts: Broadcast[]
  firstAt?: number
  lastAt?: number
  eventTimes: readonly number[]
}

export const COMBO_WINDOW_MS = 8000
export const FRENZY_COMBO = 12
export const STALL_MS = 45000
export const JAR_CAPACITY = 10000
export const TICKER_MAX = 36
export const MAX_DISPLAY_TASKS = 48

const WORKER_TINTS = [34, 24, 42, 18, 48, 30] as const

function workerTintOf(id: string): number {
  return WORKER_TINTS[shortHash(id) % WORKER_TINTS.length] ?? 34
}

export function activeComboOf(snapshot: Pick<SwarmSnapshot, 'combo' | 'comboAt'>, now: number): number {
  return now - snapshot.comboAt <= COMBO_WINDOW_MS ? snapshot.combo : 0
}

export function isFrenzy(combo: number): boolean {
  return combo >= FRENZY_COMBO
}

export function isStalled(agent: Pick<HiveAgentView, 'running' | 'lastAt'>, now: number): boolean {
  return agent.running && agent.lastAt !== undefined && now - agent.lastAt > STALL_MS
}

export function verbKeyOf(tool: string): string {
  const t = tool.toLowerCase()
  if (/^(read|read_image|read_file|view|cat)\b/.test(t) || t === 'read' || t === 'read_image') return 'verb.read'
  if (/^(grep|glob|search|find|ls|list|web_search)/.test(t)) return 'verb.scout'
  if (/^(bash|shell|terminal|run_code|exec|command|subprocess)/.test(t)) return 'verb.run'
  if (/(write|edit|apply_patch|patch|str_replace|create)/.test(t)) return 'verb.build'
  if (/^(web|fetch|http|curl|web_fetch)/.test(t)) return 'verb.voyage'
  if (/^(cua|computer_use)/.test(t)) return 'verb.cua'
  if (/^timeline_/.test(t)) return 'verb.plot'
  if (/^(team_|send_message|wait_agent|list_agents)/.test(t)) return 'verb.organize'
  if (/^skill\b/.test(t)) return 'verb.study'
  if (/^(present|document_)/.test(t)) return 'verb.present'
  if (/(subagent|spawn|team|agent|message|workflow|send_message)/.test(t)) return 'verb.rally'
  return 'verb.tool'
}

export function isScoringKind(kind: HiveEvent['kind']): boolean {
  return kind === 'tool-start' || kind === 'tool-end' || kind === 'assistant' || kind === 'team-task' || kind === 'team-mode' || kind === 'subagent'
}

export function emptyTotals(): HiveTotals {
  return {
    inTokens: 0, outTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0,
    toolCalls: 0, toolErrors: 0, writeOps: 0, assistantMessages: 0, userMessages: 0, turns: 0, steps: 0,
    compactions: 0, reclaimedTokens: 0,
  }
}

function countsOf(value: unknown): Partial<HiveCounts> {
  const rec = asRecord(value)
  if (rec === null) return {}
  return {
    inTokens: numOf(rec.inTokens),
    outTokens: numOf(rec.outTokens),
    cacheReadTokens: numOf(rec.cacheReadTokens),
    cacheWriteTokens: numOf(rec.cacheWriteTokens),
    reasoningTokens: numOf(rec.reasoningTokens),
    toolCalls: numOf(rec.toolCalls),
    toolErrors: numOf(rec.toolErrors),
    assistantMessages: numOf(rec.assistantMessages),
    userMessages: numOf(rec.userMessages),
    steps: numOf(rec.steps),
    turns: numOf(rec.turns),
    writeOps: numOf(rec.writeOps),
    compactions: numOf(rec.compactions),
    reclaimedTokens: numOf(rec.reclaimedTokens),
  }
}

function messagesOf(value: unknown): HiveMessage[] {
  if (!Array.isArray(value)) return []
  const out: HiveMessage[] = []
  for (const item of value) {
    const rec = asRecord(item)
    if (rec === null) continue
    if (typeof rec.seq !== 'number' || typeof rec.time !== 'number') continue
    const to = textOf(rec.to)
    const text = textOf(rec.text)
    out.push({ seq: rec.seq, time: rec.time, ...(to === undefined ? {} : { to }), ...(text === undefined ? {} : { text }) })
  }
  return out
}

function filesOf(value: unknown): HiveFileStat[] {
  if (!Array.isArray(value)) return []
  const out: HiveFileStat[] = []
  for (const item of value) {
    const rec = asRecord(item)
    if (rec === null) continue
    const path = textOf(rec.path)
    const name = textOf(rec.name)
    if (path === undefined || name === undefined) continue
    out.push({
      path,
      name,
      reads: numOf(rec.reads),
      writes: numOf(rec.writes),
      lastAt: numOf(rec.lastAt),
    })
  }
  return out
}

function eventsOf(value: unknown): HiveEvent[] {
  if (!Array.isArray(value)) return []
  const out: HiveEvent[] = []
  for (const item of value) {
    const rec = asRecord(item)
    if (rec === null) continue
    if (typeof rec.seq !== 'number' || typeof rec.time !== 'number') continue
    const kind = textOf(rec.kind)
    if (kind === undefined) continue
    out.push(rec as unknown as HiveEvent)
  }
  return out
}

function opensOf(value: unknown): HiveOpenCall[] {
  if (!Array.isArray(value)) return []
  const out: HiveOpenCall[] = []
  for (const item of value) {
    const rec = asRecord(item)
    if (rec === null) continue
    const callId = textOf(rec.callId)
    const tool = textOf(rec.tool)
    if (callId === undefined || tool === undefined) continue
    const target = textOf(rec.target)
    out.push({ callId, time: numOf(rec.time), tool, ...(target === undefined ? {} : { target }) })
  }
  return out
}

interface RawRow {
  id: string
  title?: string
  displayTitle?: string
  parentId?: string
  origin?: string
  running: boolean
  blank: boolean
  updatedAt: number
  projections: Rec
}

function rowOf(id: string, value: unknown): RawRow | null {
  const rec = asRecord(value)
  if (rec === null) return null
  return {
    id,
    ...(textOf(rec.title) === undefined ? {} : { title: textOf(rec.title) }),
    ...(textOf(rec.displayTitle) === undefined ? {} : { displayTitle: textOf(rec.displayTitle) }),
    ...(textOf(rec.parentId) === undefined ? {} : { parentId: textOf(rec.parentId) }),
    ...(textOf(rec.origin) === undefined ? {} : { origin: textOf(rec.origin) }),
    running: rec.running === true,
    blank: rec.blank === true,
    updatedAt: numOf(rec.updatedAt),
    projections: asRecord(rec.projectionValues) ?? {},
  }
}

function familyParentOf(row: RawRow): string | undefined {
  return row.origin === 'subagent' ? row.parentId : undefined
}

interface CatalogEntry { id: string; name?: string; label?: string; createdAt?: number }

function catalogOf(rows: ReadonlyMap<string, RawRow>): Map<string, CatalogEntry> {
  const out = new Map<string, CatalogEntry>()
  for (const row of rows.values()) {
    const entries = row.projections.subagentCatalog
    if (!Array.isArray(entries)) continue
    for (const item of entries) {
      const rec = asRecord(item)
      if (rec === null) continue
      const id = textOf(rec.id)
      if (id === undefined) continue
      const name = textOf(rec.name)
      const label = textOf(rec.label)
      const createdAt = typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt) ? rec.createdAt : undefined
      out.set(id, {
        id,
        ...(name === undefined ? {} : { name }),
        ...(label === undefined ? {} : { label }),
        ...(createdAt === undefined ? {} : { createdAt }),
      })
    }
  }
  return out
}

interface TeamMemberEntry { id: string; name?: string; role?: string; phase?: string }

function teamMembersOf(rows: ReadonlyMap<string, RawRow>): { members: Map<string, TeamMemberEntry>; team: Rec | null; tasks: unknown[] } {
  const members = new Map<string, TeamMemberEntry>()
  let team: Rec | null = null
  let tasks: unknown[] = []
  for (const row of rows.values()) {
    const candidate = asRecord(row.projections.agentTeam)
    if (candidate === null) continue
    const candidateMembers = Array.isArray(candidate.members) ? candidate.members : []
    const candidateTasks = Array.isArray(candidate.tasks) ? candidate.tasks : []
    if (team === null && (candidate.enabled === true || candidateMembers.length > 0 || candidateTasks.length > 0)) {
      team = candidate
      tasks = candidateTasks
    }
    for (const item of candidateMembers) {
      const rec = asRecord(item)
      if (rec === null) continue
      const id = textOf(rec.id)
      if (id === undefined) continue
      const name = textOf(rec.name)
      const role = textOf(rec.role)
      const phase = textOf(rec.phase)
      members.set(id, {
        id,
        ...(name === undefined ? {} : { name }),
        ...(role === undefined ? {} : { role }),
        ...(phase === undefined ? {} : { phase }),
      })
    }
  }
  return { members, team, tasks }
}

function tasksOf(raw: readonly unknown[]): HiveTaskView[] {
  const out: HiveTaskView[] = []
  for (const item of raw) {
    const rec = asRecord(item)
    if (rec === null) continue
    const id = textOf(rec.id)
    const subject = textOf(rec.subject)
    if (id === undefined || subject === undefined) continue
    const rawStatus = rec.status
    const status = rawStatus === 'in_progress' || rawStatus === 'completed' ? rawStatus : 'pending'
    const ownerId = textOf(rec.ownerId)
    const ownerName = textOf(rec.ownerName)
    const blockedBy = Array.isArray(rec.blockedBy) ? rec.blockedBy.filter((v): v is string => typeof v === 'string' && v !== '') : []
    const ready = rec.ready === true
    out.push({
      id,
      subject: truncate(subject, 80),
      status,
      ...(ownerId === undefined ? {} : { ownerId }),
      ...(ownerName === undefined ? {} : { ownerName }),
      blockedBy,
      ready,
      blocked: status === 'pending' && blockedBy.length > 0 && !ready,
    })
  }
  return out
}

// The DSH task dock counts leaf tasks in the active timeline tree. Its
// parents are summaries, and retired tasks no longer contribute to progress.
export function treeTasksOf(tree: unknown): HiveTaskView[] {
  const tasks = asRecord(tree)?.tasks
  if (!Array.isArray(tasks)) return []
  const visible = tasks.filter(task => task && task.status !== 'retired')
  const parents = new Set(visible.map(task => task.parent))
  return visible.filter(task => !parents.has(task.id) && textOf(task.id) && textOf(task.title)).map(task => ({
    id: task.id, subject: truncate(task.title, 80),
    status: task.status === 'done' ? 'completed' : task.status === 'active' ? 'in_progress' : 'pending',
    blockedBy: [], ready: task.status === 'pending', blocked: task.status === 'blocked',
  }))
}

function activeTreeTasks(timeline: unknown) {
  const view = asRecord(timeline)
  return Array.isArray(view?.trees) ? treeTasksOf(view.trees.find(tree => tree?.id === view.activeTreeId)) : []
}

/**
 * Build the live hive family view from the client sessions snapshot.
 * Pure and defensive: unknown or partial projection data never throws.
 */
export function buildFamily(snapshot: unknown, sessionId: string, t: Translate): FamilyView {
  const byId = asRecord(asRecord(snapshot)?.byId)
  const rows = new Map<string, RawRow>()
  if (byId !== null) {
    for (const key of Object.keys(byId)) {
      const row = rowOf(key, byId[key])
      if (row !== null && (!row.blank || key === sessionId)) rows.set(key, row)
    }
  }
  if (!rows.has(sessionId)) {
    rows.set(sessionId, { id: sessionId, running: false, blank: false, updatedAt: 0, projections: {} })
  }
  let rootId = sessionId
  const seen = new Set<string>([rootId])
  for (;;) {
    const row = rows.get(rootId)
    const parent = row === undefined ? undefined : familyParentOf(row)
    if (parent === undefined || !rows.has(parent) || seen.has(parent)) break
    seen.add(parent)
    rootId = parent
  }
  const children = new Map<string, RawRow[]>()
  for (const row of rows.values()) {
    const parent = familyParentOf(row)
    if (parent === undefined) continue
    const list = children.get(parent) ?? []
    list.push(row)
    children.set(parent, list)
  }
  const ordered: RawRow[] = []
  const visited = new Set<string>()
  const queue = [rootId]
  for (let i = 0; i < queue.length; i += 1) {
    const id = queue[i] as string
    if (visited.has(id)) continue
    visited.add(id)
    const row = rows.get(id)
    if (row === undefined) continue
    ordered.push(row)
    for (const kid of children.get(id) ?? []) queue.push(kid.id)
  }
  const rootRow = rows.get(rootId) as RawRow
  const relatives = new Map(ordered.map(row => [row.id, row]))
  const catalog = catalogOf(relatives)
  const { members, team, tasks: rawTasks } = teamMembersOf(relatives)
  const workerRows = ordered.filter(row => row.id !== rootId)
  workerRows.sort((a, b) => {
    const ca = catalog.get(a.id)?.createdAt ?? Number.POSITIVE_INFINITY
    const cb = catalog.get(b.id)?.createdAt ?? Number.POSITIVE_INFINITY
    return ca - cb || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  })
  const allRows = [rootRow, ...workerRows]
  const agents: HiveAgentView[] = []
  const totals = emptyTotals()
  let firstAt: number | undefined
  let lastAt: number | undefined
  for (const row of allRows) {
    const isLead = row.id === rootId
    const id = row.id
    const identity = asRecord(row.projections.subagent)
    const catalogEntry = catalog.get(id)
    const member = members.get(id)
    const label = textOf(identity?.label) ?? catalogEntry?.label ?? (isLead ? undefined : textOf(row.displayTitle) ?? textOf(row.title))
    let displayName: string
    if (isLead) {
      displayName = t('common.queen')
    } else {
      const candidate = (member?.role !== 'lead' ? member?.name : undefined)
        ?? catalogEntry?.name
        ?? (member?.name !== 'lead' ? member?.name : undefined)
        ?? label
        ?? textOf(row.displayTitle)
        ?? textOf(row.title)
      displayName = candidate !== undefined && candidate !== id ? truncate(candidate, 28) : t('common.workerCode', { code: callsignCode(id) })
    }
    const hive = asRecord(row.projections.hive)
    const counts = countsOf(hive?.counts)
    const recent = eventsOf(hive?.recent)
    const open = opensOf(hive?.open)
    const timeline = asRecord(row.projections.contextTimeline)
    const model = textOf(hive?.model) ?? textOf(timeline?.model)
    const contextWindow = typeof hive?.contextWindow === 'number' && Number.isFinite(hive.contextWindow) && hive.contextWindow > 0
      ? hive.contextWindow : undefined
    const pressureTokens = typeof hive?.pressureTokens === 'number' && Number.isFinite(hive.pressureTokens) && hive.pressureTokens >= 0
      ? hive.pressureTokens : undefined
    const agentFirst = typeof hive?.firstAt === 'number' && Number.isFinite(hive.firstAt) ? hive.firstAt : undefined
    const agentLast = typeof hive?.lastAt === 'number' && Number.isFinite(hive.lastAt) ? hive.lastAt : undefined
    const agent: HiveAgentView = {
      id,
      displayName,
      ...(label === undefined ? {} : { label: truncate(label, 32) }),
      isLead,
      running: row.running,
      failed: member?.phase === 'failed',
      ...(member?.phase === undefined ? {} : { teamPhase: member.phase }),
      ...(textOf(row.parentId) === undefined ? {} : { parentId: textOf(row.parentId) }),
      ...(model === undefined ? {} : { model }),
      hue: isLead ? 38 : workerTintOf(id),
      code: callsignCode(id),
      tokensIn: counts.inTokens ?? 0,
      tokensOut: counts.outTokens ?? 0,
      cacheReadTokens: counts.cacheReadTokens ?? 0,
      cacheWriteTokens: counts.cacheWriteTokens ?? 0,
      reasoningTokens: counts.reasoningTokens ?? 0,
      toolCalls: counts.toolCalls ?? 0,
      toolErrors: counts.toolErrors ?? 0,
      writeOps: counts.writeOps ?? 0,
      assistantMessages: counts.assistantMessages ?? 0,
      compactions: counts.compactions ?? 0,
      reclaimedTokens: counts.reclaimedTokens ?? 0,
      ...(contextWindow === undefined ? {} : { contextWindow }),
      ...(pressureTokens === undefined ? {} : { pressureTokens }),
      files: filesOf(hive?.files),
      messages: messagesOf(hive?.messages),
      open,
      recent,
      departure: typeof hive?.departure === 'number' ? hive.departure : undefined,
      cut: typeof hive?.cut === 'number' ? hive.cut : numOf(identity?.seq),
      ...(agentFirst === undefined ? {} : { firstAt: agentFirst }),
      ...(agentLast === undefined ? {} : { lastAt: agentLast }),
      updatedAt: row.updatedAt,
    }
    agents.push(agent)
    totals.inTokens += counts.inTokens ?? 0
    totals.outTokens += counts.outTokens ?? 0
    totals.cacheReadTokens += counts.cacheReadTokens ?? 0
    totals.cacheWriteTokens += counts.cacheWriteTokens ?? 0
    totals.reasoningTokens += counts.reasoningTokens ?? 0
    totals.toolCalls += counts.toolCalls ?? 0
    totals.toolErrors += counts.toolErrors ?? 0
    totals.writeOps += counts.writeOps ?? 0
    totals.assistantMessages += counts.assistantMessages ?? 0
    totals.userMessages += counts.userMessages ?? 0
    totals.turns += counts.turns ?? 0
    totals.steps += counts.steps ?? 0
    totals.compactions += counts.compactions ?? 0
    totals.reclaimedTokens += counts.reclaimedTokens ?? 0
    if (agentFirst !== undefined && (firstAt === undefined || agentFirst < firstAt)) firstAt = agentFirst
    if (agentLast !== undefined && (lastAt === undefined || agentLast > lastAt)) lastAt = agentLast
  }
  const title = textOf(rootRow.displayTitle) ?? textOf(rootRow.title) ?? t('common.defaultTitle')
  return {
    sessionId,
    rootId,
    title,
    teamEnabled: team !== null,
    agents,
    tasks: rawTasks.length ? tasksOf(rawTasks) : activeTreeTasks(rootRow.projections.timeline),
    totals,
    ...(firstAt === undefined ? {} : { firstAt }),
    ...(lastAt === undefined ? {} : { lastAt }),
  }
}

export function taskSignature(tasks: readonly HiveTaskView[]): string {
  return tasks.map(task => `${task.id}:${task.status}:${task.ownerId ?? ''}:${task.ownerName ?? ''}:${task.subject}:${task.blocked ? '1' : '0'}`).join('|')
}

export function agentSignature(agents: readonly HiveAgentView[]): string {
  return agents.map(agent => `${agent.id}:${agent.displayName}:${agent.running ? '1' : '0'}:${agent.lastAt ?? 0}`).join('|')
}

export function maxSeqOf(events: readonly HiveEvent[]): number {
  let max = 0
  for (const event of events) if (event.seq > max) max = event.seq
  return max
}

export function bestWorkerOf(agents: readonly HiveAgentView[]): HiveAgentView | null {
  let best: HiveAgentView | null = null
  let bestScore = -1
  for (const agent of agents) {
    if (agent.isLead) continue
    const score = agent.tokensOut + agent.toolCalls * 25 + agent.writeOps * 40 + shortHash(agent.id) % 1
    if (score > bestScore) {
      bestScore = score
      best = agent
    }
  }
  return best
}

export function levelOf(peakAgents: number): { level: number; key: string } {
  if (peakAgents <= 1) return { level: 1, key: 'level.solo' }
  if (peakAgents <= 3) return { level: 2, key: 'level.scout' }
  if (peakAgents <= 6) return { level: 3, key: 'level.squad' }
  if (peakAgents <= 12) return { level: 4, key: 'level.swarm' }
  if (peakAgents <= 24) return { level: 5, key: 'level.flood' }
  return { level: 6, key: 'level.mega' }
}

export function jarStateOf(outTokens: number): { jars: number; fill: number } {
  const safe = Math.max(0, outTokens)
  const jars = Math.floor(safe / JAR_CAPACITY)
  const fill = (safe % JAR_CAPACITY) / JAR_CAPACITY
  return { jars, fill: safe > 0 && fill === 0 ? 1 : fill }
}
