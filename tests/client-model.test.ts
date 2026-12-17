import { describe, expect, it } from 'vitest'
import { DICT_ZH } from '../src/client/i18n'
import {
  activeComboOf,
  bestWorkerOf,
  buildFamily,
  isStalled,
  jarStateOf,
  levelOf,
  verbKeyOf,
  type Translate,
} from '../src/client/model'
import { SwarmStore, type StoreSignal } from '../src/client/store'
import type { HiveEvent } from '../src/shared/hive'

const t: Translate = (key, params) => (DICT_ZH[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''))

const counts = {
  inTokens: 0, outTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0,
  toolCalls: 0, toolErrors: 0, assistantMessages: 0, userMessages: 0, steps: 0, turns: 0, writeOps: 0,
}

function event(seq: number, kind: HiveEvent['kind'], extra: Partial<HiveEvent> = {}, time = 1000 + seq): HiveEvent {
  return { seq, time, kind, ...extra }
}

function row(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    displayTitle: `Title ${id}`,
    running: false,
    blank: false,
    updatedAt: 1000,
    origin: undefined,
    parentId: undefined,
    projectionValues: {},
    ...extra,
  }
}

function snapshot(byId: Record<string, unknown>) {
  return { ids: Object.keys(byId), byId }
}

function familySnapshot(options: { running?: boolean; eventsForLead?: HiveEvent[]; eventsForWorker?: HiveEvent[]; taskStatus?: string; outTokens?: number; workerRunning?: boolean } = {}) {
  const leadEvents = options.eventsForLead ?? []
  const workerEvents = options.eventsForWorker ?? []
  const outTokens = options.outTokens ?? 0
  return snapshot({
    lead: row('lead', {
      running: options.running === true,
      projectionValues: {
        agentTeam: {
          enabled: true,
          members: [
            { id: 'lead', name: 'lead', role: 'lead', phase: 'active' },
            { id: 'worker-a', name: 'scout-1', role: 'teammate', phase: 'active' },
          ],
          tasks: [
            { id: 't1', subject: 'Map the hive', status: options.taskStatus ?? 'in_progress', ownerId: 'worker-a', ownerName: 'scout-1', blockedBy: [], ready: true },
            {
              id: 't2', subject: 'Build the comb',
              status: options.taskStatus === 'completed' ? 'completed' : 'pending',
              blockedBy: options.taskStatus === 'completed' ? [] : ['t1'],
              ready: options.taskStatus === 'completed',
            },
          ],
        },
        subagentCatalog: [
          { id: 'worker-a', name: 'scout-1', label: 'researcher', mode: 'continuable', createdAt: 10 },
          { id: 'worker-b', name: 'builder-2', label: 'builder', mode: 'continuable', createdAt: 20 },
        ],
        hive: {
          v: 1, firstAt: 1001, lastAt: 2000,
          counts: { ...counts, outTokens, toolCalls: 3, writeOps: 1, assistantMessages: 2, inTokens: 90 },
          open: [], recent: leadEvents,
        },
      },
    }),
    'worker-a': row('worker-a', {
      origin: 'subagent', parentId: 'lead', running: options.workerRunning ?? options.running ?? false,
      projectionValues: {
        subagent: { mode: 'continuable', label: 'researcher', seq: 1 },
        contextTimeline: { model: 'deepseek-chat' },
        hive: {
          v: 1, firstAt: 1002, lastAt: 2000,
          counts: { ...counts, toolCalls: 5, outTokens: 420, writeOps: 2, toolErrors: 1 },
          open: [{ callId: 'c1', time: 1990, tool: 'bash', target: 'pnpm test' }], recent: workerEvents,
        },
      },
    }),
    'worker-b': row('worker-b', {
      origin: 'subagent', parentId: 'lead',
      projectionValues: { subagent: { mode: 'continuable', label: 'builder', seq: 1 }, hive: { v: 1, counts: { ...counts }, open: [], recent: [] } },
    }),
    sides: row('sides', { origin: 'side', parentId: 'lead', projectionValues: {} }),
  })
}

describe('client family model', () => {
  it('builds the subagent family with real names, roles, tasks and totals', () => {
    const family = buildFamily(familySnapshot({ outTokens: 420, running: true }), 'lead', t)
    expect(family.agents.map(a => a.displayName)).toEqual(['蜂后', 'scout-1', 'builder-2'])
    expect(family.agents.map(a => a.isLead)).toEqual([true, false, false])
    expect(family.agents[1]).toMatchObject({ label: 'researcher', model: 'deepseek-chat', toolCalls: 5, tokensOut: 420, toolErrors: 1 })
    expect(family.agents[1]?.open[0]).toMatchObject({ tool: 'bash', target: 'pnpm test' })
    expect(family.tasks).toHaveLength(2)
    expect(family.tasks[1]).toMatchObject({ blocked: true, blockedBy: ['t1'] })
    expect(family.totals).toMatchObject({ inTokens: 90, outTokens: 840, toolCalls: 8, writeOps: 3, assistantMessages: 2 })
    expect(family.teamEnabled).toBe(true)
    expect(family.agents.some(a => a.id === 'sides')).toBe(false)
  })

  it('derives from any family member and falls back to stable worker callsigns', () => {
    const raw = snapshot({
      lead: row('lead'),
      orphan: row('orphan', { origin: 'subagent', parentId: 'lead', displayTitle: 'Named by title' }),
    })
    const fromChild = buildFamily(raw, 'orphan', t)
    expect(fromChild.rootId).toBe('lead')
    expect(fromChild.agents.map(a => a.id)).toEqual(['lead', 'orphan'])
    expect(fromChild.agents[1]?.displayName).toBe('Named by title')
    const anonymous = snapshot({ lead: row('lead'), hidden: row('hidden', { origin: 'subagent', parentId: 'lead', displayTitle: '', title: '' }) })
    const built = buildFamily(anonymous, 'lead', t)
    expect(built.agents[1]?.displayName).toMatch(/^工蜂-[0-9A-Z]{2}$/)
    expect(buildFamily(anonymous, 'lead', t).agents[1]?.displayName).toBe(built.agents[1]?.displayName)
  })

  it('exposes tiny pure helpers', () => {
    expect(verbKeyOf('read')).toBe('verb.read')
    expect(verbKeyOf('grep')).toBe('verb.scout')
    expect(verbKeyOf('bash')).toBe('verb.run')
    expect(verbKeyOf('apply_patch')).toBe('verb.build')
    expect(verbKeyOf('web_search')).toBe('verb.scout')
    expect(levelOf(1).level).toBe(1)
    expect(levelOf(9).key).toBe('level.swarm')
    expect(levelOf(40).level).toBe(6)
    expect(jarStateOf(0)).toEqual({ jars: 0, fill: 0 })
    expect(jarStateOf(25000)).toEqual({ jars: 2, fill: 0.5 })
    expect(activeComboOf({ combo: 5, comboAt: 1000 }, 8000)).toBe(5)
    expect(activeComboOf({ combo: 5, comboAt: 1000 }, 9500)).toBe(0)
    expect(isStalled({ running: true, lastAt: 0 }, 50000)).toBe(true)
    expect(isStalled({ running: false, lastAt: 0 }, 50000)).toBe(false)
    const family = buildFamily(familySnapshot({ running: true }), 'lead', t)
    expect(bestWorkerOf(family.agents)?.displayName).toBe('scout-1')
  })
})

class FakeList {
  value: unknown

  listeners = new Set<() => void>()

  constructor(value: unknown) { this.value = value }

  getSnapshot = () => this.value

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  set(value: unknown): void {
    this.value = value
    for (const listener of [...this.listeners]) listener()
  }
}

function fakeClient(list: FakeList) {
  return { get: (name: string) => (name === 'sessions' ? { list } : undefined) }
}

describe('SwarmStore live transitions', () => {
  it('turns fresh events into broadcasts, combo and activity signals', () => {
    const list = new FakeList(familySnapshot({ running: true }))
    const store = new SwarmStore(fakeClient(list), 'lead', t)
    const signals: StoreSignal[] = []
    store.onSignal(signal => signals.push(signal))
    store.start()
    expect(store.getSnapshot().phase).toBe('working')
    expect(store.getSnapshot().combo).toBe(0)
    const nextLead = event(10, 'tool-start', { tool: 'read', target: 'App.tsx' })
    list.set(familySnapshot({ running: true, eventsForLead: [nextLead] }))
    expect(store.getSnapshot().combo).toBe(1)
    expect(store.getSnapshot().broadcasts.at(-1)).toMatchObject({ text: '蜂后 正在阅读「App.tsx」', tone: 'tool' })
    list.set(familySnapshot({
      running: true,
      eventsForLead: [nextLead, event(11, 'assistant', { outTokens: 1200 })],
      eventsForWorker: [event(3, 'tool-start', { tool: 'bash', target: 'pnpm test' })],
      outTokens: 1200,
    }))
    expect(store.getSnapshot().combo).toBeGreaterThanOrEqual(2)
    expect(store.getSnapshot().bestCombo).toBeGreaterThanOrEqual(2)
    expect(store.getSnapshot().broadcasts.some(item => item.text.includes('+1.2k'))).toBe(true)
    expect(store.getSnapshot().broadcasts.some(item => item.text.includes('scout-1') && item.text.includes('执行'))).toBe(true)
    expect(signals.some(signal => signal.type === 'activity' && signal.event.kind === 'assistant')).toBe(true)
    expect(store.liveMood(Date.now()).eventsPerMinute).toBeGreaterThan(0)
    store.dispose()
  })

  it('announces task completion and celebrates when the team finishes', () => {
    const list = new FakeList(familySnapshot({ running: true }))
    const store = new SwarmStore(fakeClient(list), 'lead', t)
    const signals: StoreSignal[] = []
    store.onSignal(signal => signals.push(signal))
    store.start()
    expect(store.getSnapshot().broadcasts).toHaveLength(0)
    list.set(familySnapshot({ running: true, taskStatus: 'completed' }))
    expect(store.getSnapshot().broadcasts.some(item => item.text.includes('巢格封顶'))).toBe(true)
    expect(signals.some(signal => signal.type === 'ceremony' && signal.ceremony === 'task-complete')).toBe(true)
    list.set(familySnapshot({ running: false, taskStatus: 'completed' }))
    expect(store.getSnapshot().phase).toBe('victory')
    expect(signals.some(signal => signal.type === 'ceremony' && signal.ceremony === 'victory')).toBe(true)
    expect(store.getSnapshot().broadcasts.at(-1)?.tone).toBe('epic')
    store.dispose()
  })

  it('starts idle on a finished session without replaying history as live events', () => {
    const finished = event(9, 'assistant', { outTokens: 50 })
    const list = new FakeList(familySnapshot({ running: false, taskStatus: 'completed', eventsForLead: [finished] }))
    const store = new SwarmStore(fakeClient(list), 'lead', t)
    store.start()
    expect(store.getSnapshot().combo).toBe(0)
    expect(store.getSnapshot().broadcasts).toHaveLength(0)
    expect(store.getSnapshot().phase).toBe('victory')
    store.dispose()
  })

  it('does not declare victory when the team pauses with unfinished tasks', () => {
    const list = new FakeList(familySnapshot({ running: true, taskStatus: 'in_progress' }))
    const store = new SwarmStore(fakeClient(list), 'lead', t)
    const signals: StoreSignal[] = []
    store.onSignal(signal => signals.push(signal))
    store.start()
    list.set(familySnapshot({ running: false, taskStatus: 'in_progress' }))
    expect(store.getSnapshot().phase).toBe('idle')
    expect(signals.some(signal => signal.type === 'ceremony' && signal.ceremony === 'victory')).toBe(false)
    expect(store.getSnapshot().broadcasts.some(item => item.tone === 'epic' && item.text.includes('满载归巢'))).toBe(false)
    list.set(familySnapshot({ running: false, taskStatus: 'completed' }))
    expect(store.getSnapshot().phase).toBe('victory')
    store.dispose()
  })

  it('treats a two-member team without a task board as wrapped up, not victorious', () => {
    const raw = familySnapshot({ running: true })
    const lead = raw.byId.lead as { projectionValues: Record<string, unknown> }
    const team = lead.projectionValues.agentTeam as { tasks: unknown[] }
    team.tasks = []
    const list = new FakeList(raw)
    const store = new SwarmStore(fakeClient(list), 'lead', t)
    const signals: StoreSignal[] = []
    store.onSignal(signal => signals.push(signal))
    store.start()
    const stopped = familySnapshot({ running: false })
    const stoppedLead = stopped.byId.lead as { projectionValues: Record<string, unknown> }
    ;(stoppedLead.projectionValues.agentTeam as { tasks: unknown[] }).tasks = []
    list.set(stopped)
    expect(store.getSnapshot().phase).toBe('idle')
    expect(signals.some(signal => signal.type === 'ceremony' && signal.ceremony === 'victory')).toBe(false)
    store.dispose()
  })
})

describe('DSH task tree selection', () => {
  it('counts only active-tree leaves and never borrows a different session’s board or member names', () => {
    const raw = snapshot({
      unrelated: row('unrelated', { projectionValues: {
        agentTeam: { enabled: true, members: [{ id: 'worker', name: 'Other worker' }], tasks: [{ id: 'x', subject: 'Unrelated' }] },
      } }),
      lead: row('lead', { projectionValues: { timeline: { activeTreeId: 'current', trees: [
        { id: 'old', tasks: [{ id: 'old', title: 'Archived' }] },
        { id: 'current', tasks: [
          { id: 'parent', title: 'Plan' }, { id: 'one', title: 'Work', parent: 'parent', status: 'done' },
          { id: 'two', title: 'Review', status: 'blocked' }, { id: 'three', title: 'Removed', status: 'retired' },
        ] },
      ] } } }),
      worker: row('worker', { origin: 'subagent', parentId: 'lead' }),
    })
    const family = buildFamily(raw, 'worker', t)
    expect(family.teamEnabled).toBe(false)
    expect(family.agents[1].displayName).not.toBe('Other worker')
    expect(family.tasks).toMatchObject([{ id: 'one', status: 'completed' }, { id: 'two', blocked: true }])
  })
})
