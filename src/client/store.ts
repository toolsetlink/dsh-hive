import type { HiveEvent } from '../shared/hive'
import {
  COMBO_WINDOW_MS,
  FRENZY_COMBO,
  TICKER_MAX,
  activeComboOf,
  buildFamily,
  isScoringKind,
  maxSeqOf,
  taskSignature,
  verbKeyOf,
  type Broadcast,
  type FamilyView,
  type HiveAgentView,
  type HivePhase,
  type HiveTaskView,
  type SwarmSnapshot,
  type Translate,
} from './model'
import { formatCompact, truncate } from './utils'

export type CeremonyKind = 'expedition' | 'victory' | 'task-complete' | 'milestone'

export type StoreSignal =
  | { type: 'activity'; at: number; agentId: string; event: HiveEvent }
  | { type: 'agent-arrived'; at: number; agentId: string }
  | { type: 'ceremony'; at: number; ceremony: CeremonyKind; count?: number; agentId?: string }

interface SessionsListLike {
  getSnapshot(): unknown
  subscribe(listener: () => void): () => void
}

interface SessionsFaceLike {
  list?: SessionsListLike
  refreshSubagents?(parentSessionId: string): Promise<unknown>
}

export interface ClientHost {
  get(name: string): unknown
}

const EMPTY_FAMILY: FamilyView = {
  sessionId: '',
  rootId: '',
  title: '',
  teamEnabled: false,
  agents: [],
  tasks: [],
  totals: {
    inTokens: 0, outTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0,
    toolCalls: 0, toolErrors: 0, writeOps: 0, assistantMessages: 0, userMessages: 0, turns: 0, steps: 0,
    compactions: 0, reclaimedTokens: 0,
  },
}

/**
 * Client-side fan-in for one Agent family. It subscribes to the Session list
 * snapshot, merges every family member's `hive` projection, detects live
 * events and task transitions, and emits both HUD snapshots and animation
 * signals.
 */
export class SwarmStore {
  readonly sessionId: string

  private readonly ctx: ClientHost

  private readonly t: Translate

  private face: SessionsFaceLike | null = null

  private detachList: (() => void) | null = null

  private disposed = false

  private initialized = false

  private family: FamilyView = EMPTY_FAMILY

  private snapshot: SwarmSnapshot

  private readonly snapshotListeners = new Set<() => void>()

  private readonly signalListeners = new Set<(signal: StoreSignal) => void>()

  private readonly seenSeq = new Map<string, number>()

  private readonly seenAgents = new Set<string>()

  private seenTasks: Map<string, { status: string; ownerKey: string; subject: string; blocked: boolean }> = new Map()

  private seenTeamEnabled = false

  private taskSignatureValue = ''

  private broadcasts: Broadcast[] = []

  private broadcastCounter = 0

  private combo = 0

  private lastBeatAt = 0

  private bestCombo = 0

  private eventTimes: number[] = []

  private everActive = false

  private victory = false

  private victorySignature = ''

  private peakAgents = 0

  private expeditionAnnounced = false

  private initializedAt = 0

  constructor(ctx: ClientHost, sessionId: string, t: Translate) {
    this.ctx = ctx
    this.sessionId = sessionId
    this.t = t
    this.snapshot = this.compose(EMPTY_FAMILY, Date.now())
  }

  start(): void {
    if (this.detachList !== null || this.disposed) return
    const raw = this.ctx.get('sessions')
    const face = raw !== null && typeof raw === 'object' ? raw as SessionsFaceLike : null
    const list = face?.list
    if (face !== null && face !== undefined && list !== undefined && typeof list.getSnapshot === 'function' && typeof list.subscribe === 'function') {
      this.face = face
      this.detachList = list.subscribe(() => { this.rebuild() })
      if (typeof face.refreshSubagents === 'function') {
        try {
          void Promise.resolve(face.refreshSubagents(this.sessionId)).catch(() => {})
        } catch {
          /* refreshing subagent rows is best-effort */
        }
      }
    }
    this.rebuild()
  }

  dispose(): void {
    this.disposed = true
    try {
      this.detachList?.()
    } catch {
      /* ignore detach failure */
    }
    this.detachList = null
    this.snapshotListeners.clear()
    this.signalListeners.clear()
  }

  subscribe = (listener: () => void): (() => void) => {
    this.snapshotListeners.add(listener)
    return () => { this.snapshotListeners.delete(listener) }
  }

  getSnapshot = (): SwarmSnapshot => this.snapshot

  getServerSnapshot = (): SwarmSnapshot => this.snapshot

  onSignal(listener: (signal: StoreSignal) => void): () => void {
    this.signalListeners.add(listener)
    return () => { this.signalListeners.delete(listener) }
  }

  private emitSignal(signal: StoreSignal): void {
    for (const listener of [...this.signalListeners]) {
      try {
        listener(signal)
      } catch {
        /* a broken sink must never break the data store */
      }
    }
  }

  private publish(): void {
    for (const listener of [...this.snapshotListeners]) {
      try {
        listener()
      } catch {
        /* ignore subscriber failures */
      }
    }
  }

  private rebuild(): void {
    if (this.disposed) return
    const raw = this.face?.list?.getSnapshot()
    const now = Date.now()
    const family = buildFamily(raw, this.sessionId, this.t)
    const hadAnyRunning = this.family.agents.some(agent => agent.running)
    this.family = family

    if (!this.initialized) {
      this.initialized = true
      this.initializedAt = now
      for (const agent of family.agents) {
        this.seenAgents.add(agent.id)
        this.seenSeq.set(agent.id, maxSeqOf(agent.recent))
      }
      this.seenTasks = taskMapOf(family.tasks)
      this.taskSignatureValue = taskSignature(family.tasks)
      this.seenTeamEnabled = family.teamEnabled
      this.everActive = family.agents.some(agent => agent.running)
      this.peakAgents = family.agents.length
      this.victory = !this.everActive && isFinishedMission(family)
      if (this.victory) this.victorySignature = taskSignature(family.tasks)
      this.composeAndPublish(family, now)
      return
    }

    let completedNow = 0
    let addedWorker = false
    for (const agent of family.agents) {
      const previousSeq = this.seenSeq.get(agent.id)
      if (previousSeq === undefined) {
        this.seenSeq.set(agent.id, maxSeqOf(agent.recent))
        this.seenAgents.add(agent.id)
        if (!agent.isLead) {
          addedWorker = true
          this.pushBroadcast(now, this.t('ticker.newWorker', { name: agent.displayName }), agent.running ? 'epic' : 'info', agent.id)
          this.emitSignal({ type: 'agent-arrived', at: now, agentId: agent.id })
        }
        continue
      }
      if (agent.recent.length === 0) continue
      const fresh = agent.recent.filter(event => event.seq > previousSeq).sort((a, b) => a.seq - b.seq)
      if (fresh.length > 0) {
        this.seenSeq.set(agent.id, Math.max(previousSeq, ...fresh.map(event => event.seq)))
        for (const event of fresh) this.handleLiveEvent(agent, event, now)
      }
    }

    const nextTasks = taskMapOf(family.tasks)
    for (const task of family.tasks) {
      const previous = this.seenTasks.get(task.id)
      const owner = task.ownerName ?? this.ownerNameOf(family, task)
      if (previous === undefined) {
        if (task.status === 'completed') {
          completedNow += 1
          this.pushBroadcast(now, this.t('ticker.taskDone', { subject: truncate(task.subject, 40) }), 'success')
          this.emitSignal({ type: 'ceremony', at: now, ceremony: 'task-complete', count: task.id ? 1 : 0 })
        } else if (task.status === 'in_progress') {
          this.pushBroadcast(now, this.t('ticker.taskStarted', { agent: owner, subject: truncate(task.subject, 40) }), 'info')
        } else if (task.blocked) {
          this.pushBroadcast(now, this.t('ticker.taskBlocked', { subject: truncate(task.subject, 40) }), 'warn')
        } else {
          this.pushBroadcast(now, this.t('ticker.newTask', { subject: truncate(task.subject, 40) }), 'info')
        }
        continue
      }
      if (previous.status !== task.status) {
        if (task.status === 'completed') {
          completedNow += 1
          this.pushBroadcast(now, this.t('ticker.taskDone', { subject: truncate(task.subject, 40) }), 'success')
          this.emitSignal({ type: 'ceremony', at: now, ceremony: 'task-complete' })
        } else if (task.status === 'in_progress') {
          this.pushBroadcast(now, this.t('ticker.taskStarted', { agent: owner, subject: truncate(task.subject, 40) }), 'info')
        } else if (task.status === 'pending' && previous.status !== 'pending') {
          this.pushBroadcast(now, this.t('ticker.taskReopened', { subject: truncate(task.subject, 40) }), 'warn')
        }
      }
      if (task.blocked && !previous.blocked) {
        this.pushBroadcast(now, this.t('ticker.taskBlocked', { subject: truncate(task.subject, 40) }), 'warn')
      }
      if (task.ownerName !== undefined && task.ownerName !== previous.ownerKey && task.status !== 'completed') {
        this.pushBroadcast(now, this.t('ticker.taskAssigned', { agent: owner, subject: truncate(task.subject, 40) }), 'info')
      }
    }
    this.seenTasks = nextTasks
    const nextSignature = taskSignature(family.tasks)
    if (nextSignature !== this.taskSignatureValue) this.taskSignatureValue = nextSignature

    const anyRunning = family.agents.some(agent => agent.running)
    if (!this.seenTeamEnabled && family.teamEnabled) {
      this.announceExpedition(now, family)
    }
    this.seenTeamEnabled = family.teamEnabled

    if (this.teamEnabled(family) && addedWorker && anyRunning && !this.expeditionAnnounced) {
      this.announceExpedition(now, family)
    }
    if (completedNow > 0) {
      const completed = family.tasks.filter(task => task.status === 'completed').length
      if (completed > 0 && completed % 5 === 0) {
        this.pushBroadcast(now, this.t('ticker.milestone', { count: completed }), 'epic')
        this.emitSignal({ type: 'ceremony', at: now, ceremony: 'milestone', count: completed })
      }
    }

    if (anyRunning) {
      this.victory = false
      this.everActive = true
    } else {
      if (!anyRunning) this.expeditionAnnounced = false
      if (hadAnyRunning) {
        this.finishWork(family, now)
      } else {
        this.victory = isFinishedMission(family)
        if (!this.victory) this.victorySignature = ''
      }
    }
    this.everActive = this.everActive || anyRunning
    this.peakAgents = Math.max(this.peakAgents, family.agents.length)
    this.composeAndPublish(family, now)
  }

  private teamEnabled(family: FamilyView): boolean {
    return family.teamEnabled
  }

  private announceExpedition(now: number, family: FamilyView): void {
    if (this.expeditionAnnounced) return
    this.expeditionAnnounced = true
    const workers = Math.max(0, family.agents.length - 1)
    this.pushBroadcast(now, this.t('ticker.expedition', { count: workers }), 'epic')
    this.emitSignal({ type: 'ceremony', at: now, ceremony: 'expedition' })
  }

  private finishWork(family: FamilyView, now: number): void {
    const finished = isFinishedMission(family)
    if (finished) {
      this.victory = true
      const signature = taskSignature(family.tasks)
      if (this.victorySignature !== signature) {
        this.victorySignature = signature
        this.pushBroadcast(now, this.t('ticker.victory'), 'epic')
        this.emitSignal({ type: 'ceremony', at: now, ceremony: 'victory' })
      }
      return
    }
    this.victory = false
    this.victorySignature = ''
    if (family.totals.assistantMessages > 0) {
      this.pushBroadcast(now, this.t('ticker.wrapUp', { honey: formatCompact(family.totals.outTokens) }), 'success')
    }
  }

  private handleLiveEvent(agent: HiveAgentView, event: HiveEvent, now: number): void {
    this.eventTimes.push(now)
    if (this.eventTimes.length > 600) this.eventTimes = this.eventTimes.slice(-400)
    if (isScoringKind(event.kind)) {
      const gap = now - this.lastBeatAt
      this.combo = this.lastBeatAt > 0 && gap <= COMBO_WINDOW_MS ? this.combo + 1 : 1
      this.lastBeatAt = now
      this.bestCombo = Math.max(this.bestCombo, this.combo)
    }
    this.everActive = true
    this.emitSignal({ type: 'activity', at: now, agentId: agent.id, event })

    switch (event.kind) {
      case 'tool-start': {
        const tool = event.tool ?? 'tool'
        const key = verbKeyOf(tool)
        const verb = this.t(key)
        const target = event.target === undefined ? undefined : truncate(event.target, 48)
        this.pushBroadcast(
          now,
          target === undefined
            ? this.t('ticker.toolBare', { agent: agent.displayName, verb })
            : this.t('ticker.tool', { agent: agent.displayName, verb, target }),
          'tool',
          agent.id,
        )
        break
      }
      case 'tool-end': {
        if (event.ok === false) {
          this.pushBroadcast(now, this.t('ticker.toolError', { agent: agent.displayName, tool: event.tool ?? 'tool' }), 'error', agent.id)
        } else if ((event.ms ?? 0) >= 6000 && event.tool !== undefined) {
          this.pushBroadcast(now, this.t('ticker.slowDone', { agent: agent.displayName, tool: event.tool }), 'success', agent.id)
        }
        break
      }
      case 'assistant': {
        const out = Math.round(event.outTokens ?? 0)
        this.pushBroadcast(
          now,
          out > 0
            ? this.t('ticker.assistant', { agent: agent.displayName, honey: formatCompact(out) })
            : this.t('ticker.assistantZero', { agent: agent.displayName }),
          'success',
          agent.id,
        )
        break
      }
      case 'turn-end': {
        if (event.reason === 'error') {
          this.pushBroadcast(now, this.t('ticker.turnFailed', { agent: agent.displayName }), 'error', agent.id)
        }
        break
      }
      case 'context': {
        this.pushBroadcast(now, this.t('ticker.context', { window: formatCompact(event.window ?? 0) }), 'info', agent.id)
        break
      }
      case 'compaction': {
        this.pushBroadcast(
          now,
          this.t(event.pruned === true ? 'ticker.pruned' : 'ticker.compacted', { honey: formatCompact(event.reclaimed ?? 0) }),
          'info',
          agent.id,
        )
        break
      }
      default:
        break
    }
  }

  private ownerNameOf(family: FamilyView, task: HiveTaskView): string {
    if (task.ownerId !== undefined) {
      const owner = family.agents.find(agent => agent.id === task.ownerId)
      if (owner !== undefined) return owner.displayName
    }
    if (task.ownerName !== undefined && task.ownerName !== '') return task.ownerName
    return this.t('common.someone')
  }

  private pushBroadcast(time: number, text: string, tone: Broadcast['tone'], agentId?: string): void {
    this.broadcastCounter += 1
    const item: Broadcast = {
      id: `b${this.broadcastCounter}`,
      time,
      text,
      tone,
      ...(agentId === undefined ? {} : { agentId }),
    }
    this.broadcasts = this.broadcasts.length >= TICKER_MAX ? [...this.broadcasts.slice(-(TICKER_MAX - 1)), item] : [...this.broadcasts, item]
  }

  private composeAndPublish(family: FamilyView, now: number): void {
    this.snapshot = this.compose(family, now)
    this.publish()
  }

  private compose(family: FamilyView, now: number): SwarmSnapshot {
    const anyRunning = family.agents.some(agent => agent.running)
    let phase: HivePhase = 'idle'
    if (anyRunning) phase = 'working'
    else if (this.victory) phase = 'victory'
    const recentTimes = this.eventTimes.length > 0 ? this.eventTimes.filter(time => now - time <= 60000) : []
    return {
      sessionId: this.sessionId,
      title: family.title,
      phase,
      agents: family.agents,
      tasks: family.tasks,
      teamEnabled: family.teamEnabled,
      totals: family.totals,
      combo: this.combo,
      comboAt: this.lastBeatAt,
      bestCombo: this.bestCombo,
      peakAgents: this.peakAgents,
      observed: this.everActive || family.totals.assistantMessages > 0,
      broadcasts: this.broadcasts,
      ...(family.firstAt === undefined ? {} : { firstAt: family.firstAt }),
      ...(family.lastAt === undefined ? {} : { lastAt: family.lastAt }),
      eventTimes: recentTimes,
    }
  }

  liveMood(now: number): { combo: number; frenzy: boolean; heat: number; eventsPerMinute: number } {
    const combo = activeComboOf(this.snapshot, now)
    const eventsPerMinute = this.eventTimes.filter(time => now - time <= 60000).length
    const inBurst = this.eventTimes.filter(time => now - time <= 8000).length
    return { combo, frenzy: combo >= FRENZY_COMBO, heat: Math.min(1, inBurst / 14), eventsPerMinute }
  }
}

function taskMapOf(tasks: readonly HiveTaskView[]): Map<string, { status: string; ownerKey: string; subject: string; blocked: boolean }> {
  const out = new Map<string, { status: string; ownerKey: string; subject: string; blocked: boolean }>()
  for (const task of tasks) {
    out.set(task.id, {
      status: task.status,
      ownerKey: task.ownerName ?? task.ownerId ?? '',
      subject: task.subject,
      blocked: task.blocked,
    })
  }
  return out
}

function isFinishedMission(family: FamilyView): boolean {
  const tasks = family.tasks
  return tasks.length > 0 && tasks.every(task => task.status === 'completed')
}

// Re-exported constants help callers avoid duplicating timing semantics.
export { COMBO_WINDOW_MS }
