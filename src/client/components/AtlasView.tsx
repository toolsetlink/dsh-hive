import {
  Fragment,
  createElement as h,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type { CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { soundHub } from '../audio'
import { useReplay, ReplayBar } from './Replay'
import { NS } from '../i18n'
import { IconArrow, IconClose, IconCollapse, IconExpand, IconScroll, IconSound, IconSoundOff } from '../icons'
import {
  JAR_CAPACITY,
  MAX_DISPLAY_TASKS,
  activeComboOf,
  isFrenzy,
  isStalled,
  jarStateOf,
  levelOf,
  verbKeyOf,
  type HiveAgentView,
  type SwarmSnapshot,
  type Translate,
} from '../model'
import { SwarmStore } from '../store'
import { clamp, formatCompact, formatDuration, formatInt, truncate } from '../utils'
import type { HiveEvent } from '../../shared/hive'
import { GardenIcon, GardenMark, GardenView } from './GardenView'
import { ReportOverlay } from './ReportOverlay'
import { SettingsButton } from './SettingsOverlay'
import { AtlasBoard } from './AtlasBoard'
import {
  archetypeKeyOf,
  cacheHitPercentOfAgent,
  contextFactsOf,
  readOutline,
  type AtlasProjectionValues,
  type ContextBreakdownValue,
  type ContextPressureValue,
  type GoalValue,
  type OutlineTurn,
  type SessionStatsValue,
  type TokenUsageValue,
} from '../atlas'

export type ProjectionReader = (key: string) => unknown

export interface AtlasViewProps extends HiveViewProps {
  useProjection?: ProjectionReader
}

const noProjection: ProjectionReader = () => undefined

function recOf<T>(value: unknown): T | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as T : undefined
}

/** Read the live host projections that enrich the Atlas theme. All are optional. */
function useAtlasProjections(useProjection?: ProjectionReader): AtlasProjectionValues {
  const read = useProjection ?? noProjection
  const pressure = read('contextPressure')
  const breakdown = read('contextBreakdown')
  const usage = read('tokenUsage')
  const stats = read('sessionStats')
  const outline = read('turnOutline')
  const goal = read('goal')
  return {
    ...(recOf<ContextPressureValue>(pressure) === undefined ? {} : { pressure: recOf<ContextPressureValue>(pressure) }),
    ...(recOf<ContextBreakdownValue>(breakdown) === undefined ? {} : { breakdown: recOf<ContextBreakdownValue>(breakdown) }),
    ...(recOf<TokenUsageValue>(usage) === undefined ? {} : { usage: recOf<TokenUsageValue>(usage) }),
    ...(recOf<SessionStatsValue>(stats) === undefined ? {} : { stats: recOf<SessionStatsValue>(stats) }),
    outline: readOutline(outline),
    ...(goal === undefined ? {} : { goal: (goal === null ? null : recOf<GoalValue>(goal)) ?? null }),
  }
}

export interface ClientCtxLike {
  get(name: string): unknown
  locale?: {
    bind(ns: string): Translate
    subscribe?(listener: () => void): () => void
  }
}

export interface HiveViewProps {
  client: ClientCtxLike
  sessionId?: string
}

function useClientT(client: ClientCtxLike): Translate {
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const locale = client.locale
    if (locale === undefined || typeof locale.subscribe !== 'function') return
    return locale.subscribe(() => setVersion(value => value + 1))
  }, [client])
  return useMemo(() => {
    const locale = client.locale
    return locale !== undefined && typeof locale.bind === 'function'
      ? locale.bind(NS)
      : (key: string) => key
  }, [client, version])
}

export function useSwarm(client: ClientCtxLike, sessionId: string, priority: number) {
  const t = useClientT(client)
  const store = useMemo(() => new SwarmStore(client, sessionId, t), [client, sessionId, t])
  useEffect(() => {
    store.start()
    return () => { store.dispose() }
  }, [store])
  useEffect(() => soundHub.attach(store, priority), [store, priority])
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot)
  return { snapshot, t }
}

export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(timer)
  }, [intervalMs])
  return now
}

export function useSoundPrefs() {
  return useSyncExternalStore(soundHub.subscribe, soundHub.getSnapshot, soundHub.getSnapshot)
}

export function AnimatedNumber({ value, format, className, immediate }: { immediate?: boolean; value: number; format: (n: number) => string; className?: string }) {
  const [display, setDisplay] = useState(value)
  const current = useRef(value)
  useEffect(() => {
    const from = current.current
    if (from === value) return
    const reduced = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced || immediate) {
      current.current = value
      setDisplay(value)
      return
    }
    const started = performance.now()
    const duration = 460
    let raf = 0
    const step = (now: number): void => {
      const k = Math.min(1, (now - started) / duration)
      const eased = 1 - Math.pow(1 - k, 3)
      const next = from + (value - from) * eased
      current.current = next
      setDisplay(next)
      if (k < 1) raf = requestAnimationFrame(step)
      else current.current = value
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [value, immediate])
  return <span className={className}>{format(immediate ? value : display)}</span>
}

export function clockOf(time: number): string {
  try {
    return new Date(time).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
  } catch {
    return ''
  }
}

export function statusOf(snapshot: SwarmSnapshot, t: Translate, now: number): { key: string; tone: string; label: string; anyRunning: boolean; combo: number; frenzy: boolean; stalled: boolean } {
  const anyRunning = snapshot.agents.some(agent => agent.running)
  const combo = activeComboOf(snapshot, now)
  const frenzy = anyRunning && isFrenzy(combo)
  const stalled = snapshot.agents.some(agent => isStalled(agent, now))
  if (anyRunning) {
    if (stalled) return { key: 'stalled', tone: 'warn', label: t('hud.status.stalled'), anyRunning, combo, frenzy, stalled }
    if (frenzy) return { key: 'frenzy', tone: 'frenzy', label: t('hud.status.frenzy'), anyRunning, combo, frenzy, stalled }
    return { key: 'working', tone: 'live', label: t('hud.status.working'), anyRunning, combo, frenzy, stalled }
  }
  if (snapshot.phase === 'victory') return { key: 'victory', tone: 'victory', label: t('hud.status.victory'), anyRunning, combo, frenzy, stalled }
  return { key: 'idle', tone: 'idle', label: t('hud.status.idle'), anyRunning, combo, frenzy, stalled }
}

export function gardenNote(snapshot: SwarmSnapshot, t: Translate) {
  if (snapshot.phase === 'victory') return t('ticker.victory')
  const working = snapshot.agents.filter(agent => agent.running)
  if (working.length) return t('broadcast.busy', { names: working.map(agent => agent.displayName).join(' · ') })
  if (snapshot.lastAt) return t('ticker.wrapUp', { honey: formatCompact(snapshot.totals.outTokens) })
  return t('broadcast.idleHint')
}

export function taskTitleOf(task: SwarmSnapshot['tasks'][number], t: Translate): string {
  const parts = [task.subject]
  if (task.ownerName !== undefined) parts.push(t('hud.tooltip.owner', { name: task.ownerName }))
  if (task.blocked) parts.push(t('hud.tooltip.blocked'))
  return parts.join(' · ')
}

export function eventLineOf(event: HiveEvent, t: Translate): string {
  switch (event.kind) {
    case 'tool-start': {
      const verb = t(verbKeyOf(event.tool ?? 'tool'))
      return `${verb} ${event.tool ?? 'tool'}${event.target !== undefined ? ` · ${event.target}` : ''}`
    }
    case 'tool-end':
      return `${event.tool ?? 'tool'} ${event.ok === false ? '✗' : '✓'}${event.ms !== undefined ? ` · ${(event.ms / 1000).toFixed(1)}s` : ''}`
    case 'assistant':
      return `+${formatCompact(event.outTokens ?? 0)} · ${t('hud.label.honey')}`
    case 'task-tree':
      return t('hud.inspector.tree')
    case 'team-task':
      return `${event.subject ?? event.taskId ?? ''} · ${event.status ?? ''}`
    case 'subagent':
      return `${event.name ?? event.label ?? event.childId ?? ''}`
    case 'team-mode':
      return `team · ${event.enabled === true ? 'ON' : 'OFF'}`
    case 'turn-end':
      return t(event.reason === 'error' ? 'hud.inspector.state.failed' : 'hud.inspector.home')
    case 'turn-start':
      return t('hud.inspector.state.running')
    case 'step':
      return t('hud.inspector.step')
    case 'user':
      return t('hud.inspector.user')
    case 'context':
      return t('hud.inspector.context', { model: event.model ?? '—', window: event.window === undefined ? '—' : formatCompact(event.window) })
    case 'compaction':
      return t(event.pruned === true ? 'hud.inspector.pruned' : 'hud.inspector.compacted', { n: formatCompact(event.reclaimed ?? 0) })
    default:
      return event.kind
  }
}

export function Badges({ snapshot, t, now }: { snapshot: SwarmSnapshot; t: Translate; now: number }) {
  const badges: { key: string; titleKey: string }[] = []
  if (snapshot.bestCombo >= 35) badges.push({ key: 'badge.rapid', titleKey: 'badge.rapid.title' })
  if (snapshot.bestCombo >= 20) badges.push({ key: 'badge.frenzy', titleKey: 'badge.frenzy.title' })
  if (snapshot.totals.writeOps >= 10) badges.push({ key: 'badge.architect', titleKey: 'badge.architect.title' })
  const hour = new Date(snapshot.lastAt ?? now).getHours()
  if (hour < 5 && snapshot.observed) badges.push({ key: 'badge.night', titleKey: 'badge.night.title' })
  return (
    <>
      {badges.slice(0, 3).map(badge => (
        <span key={badge.key} className="hv-badge" title={t(badge.titleKey)}>{t(badge.key)}</span>
      ))}
    </>
  )
}

function percentLabel(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—'
  return value >= 100 ? `${Math.round(value)}%` : `${value.toFixed(value < 10 ? 1 : 0)}%`
}

function AtlasInspector({ agent, detail, projectionLive, t, now, onClose }: {
  agent: HiveAgentView
  detail?: AtlasProjectionValues
  projectionLive?: boolean
  t: Translate
  now: number
  onClose: () => void
}) {
  const stalled = isStalled(agent, now)
  const stateKey = agent.failed ? 'hud.inspector.state.failed'
    : stalled ? 'hud.inspector.state.stalled'
      : agent.running ? 'hud.inspector.state.running'
        : 'hud.inspector.state.idle'
  const stateTone = agent.failed ? 'error' : stalled ? 'warn' : agent.running ? 'live' : 'idle'
  const recent = agent.recent.slice(-6).reverse()
  const live: AtlasProjectionValues = projectionLive === true ? (detail ?? {}) : {}
  const facts = contextFactsOf(agent, live, projectionLive === true ? agent.id : undefined)
  const percent = facts.percent === undefined ? undefined : clamp(facts.percent, 0, 100)
  const cache = cacheHitPercentOfAgent(agent)
  const archetype = archetypeKeyOf(agent)
  const topFiles = [...agent.files].sort((a, b) => (b.reads + b.writes * 2) - (a.reads + a.writes * 2)).slice(0, 3)
  return (
    <aside className="hv-inspector hv-atlas-inspector" aria-label={t('hud.inspector.title')}>
      <div className="hv-inspector-head">
        <div>
          <div className="hv-inspector-eyebrow">
            <span className="hv-inspector-hue" style={{ background: `hsl(${agent.hue} 92% 64%)` }} />
            {t('hud.inspector.title')}
          </div>
          <h3 className="hv-inspector-name">{agent.displayName}</h3>
          <div className="hv-inspector-tags">
            <span className={`hv-tag is-${agent.isLead ? 'gold' : 'cyan'}`}>{agent.isLead ? t('hud.inspector.lead') : t('hud.inspector.worker')}</span>
            <span className="hv-tag is-atlas">{t(`atlas.archetype.${archetype}`)}</span>
            {agent.label !== undefined ? <span className="hv-tag">{agent.label}</span> : null}
          </div>
        </div>
        <button type="button" className="hv-icon-btn" onClick={onClose} aria-label={t('report.close')} title={t('report.close')}>
          <IconClose size={15} />
        </button>
      </div>
      <dl className="hv-inspector-grid">
        <div>
          <dt>{t('hud.inspector.state')}</dt>
          <dd className={`hv-inspector-state is-${stateTone}`}><i />{t(stateKey)}</dd>
        </div>
        {agent.model !== undefined ? (
          <div>
            <dt>{t('hud.inspector.model')}</dt>
            <dd className="hv-inspector-model">{agent.model}</dd>
          </div>
        ) : null}
        <div>
          <dt>{t('hud.inspector.tokensOut')}</dt>
          <dd>{formatInt(agent.tokensOut)}</dd>
        </div>
        <div>
          <dt>{t('hud.inspector.tools')}</dt>
          <dd>{formatInt(agent.toolCalls)}</dd>
        </div>
        <div>
          <dt>{t('hud.inspector.writes')}</dt>
          <dd>{formatInt(agent.writeOps)}</dd>
        </div>
      </dl>
      <div className="hv-atlas-inspector-comb">
        <div className="hv-atlas-inspector-combhead">
          <span>{t('atlas.inspector.context')}</span>
          <strong>{percentLabel(facts.percent)}</strong>
        </div>
        <div className="hv-atlas-inspector-bar" aria-hidden="true"><i style={{ width: `${percent ?? 0}%` }} /></div>
        <div className="hv-atlas-inspector-meta">
          <span>{facts.used === undefined ? '—' : formatCompact(facts.used)} / {facts.window === undefined ? '—' : formatCompact(facts.window)}</span>
          <span>{t('atlas.inspector.cache', { value: percentLabel(cache) })}</span>
        </div>
      </div>
      <dl className="hv-inspector-grid hv-atlas-inspector-grid">
        <div>
          <dt>{t('atlas.inspector.tokensIn')}</dt>
          <dd>{formatInt(agent.tokensIn)}</dd>
        </div>
        <div>
          <dt>{t('atlas.inspector.reasoning')}</dt>
          <dd>{formatInt(agent.reasoningTokens)}</dd>
        </div>
        <div>
          <dt>{t('atlas.inspector.files')}</dt>
          <dd>{formatInt(agent.files.length)}</dd>
        </div>
        <div>
          <dt>{t('atlas.inspector.messages')}</dt>
          <dd>{formatInt(agent.messages.length)}</dd>
        </div>
        <div>
          <dt>{t('atlas.inspector.compactions')}</dt>
          <dd>{formatInt(agent.compactions)}</dd>
        </div>
      </dl>
      {topFiles.length > 0 ? (
        <div className="hv-atlas-inspector-files">
          <div className="hv-inspector-block-title">{t('atlas.inspector.topFiles')}</div>
          {topFiles.map(file => (
            <div key={file.path} className="hv-atlas-inspector-file">
              <span title={file.path}>{file.name}</span>
              <span>{t('atlas.field.reads')} {file.reads} · {t('atlas.field.writes')} {file.writes}</span>
            </div>
          ))}
        </div>
      ) : null}
      {agent.open.length > 0 ? (
        <div className="hv-inspector-open">
          <div className="hv-inspector-block-title">{t('hud.inspector.open')}</div>
          {agent.open.slice(0, 3).map(open => (
            <div key={open.callId} className="hv-inspector-open-row">
              <span className="hv-mono">{open.tool}</span>
              {open.target !== undefined ? <span className="hv-muted">{open.target}</span> : null}
            </div>
          ))}
        </div>
      ) : null}
      <div className="hv-inspector-recent">
        <div className="hv-inspector-block-title">{t('hud.inspector.recent')}</div>
        {recent.length === 0 ? <div className="hv-muted">—</div> : recent.map(event => (
          <div key={`${event.seq}-${event.kind}`} className="hv-inspector-event">
            <span className="hv-inspector-event-time">{clockOf(event.time)}</span>
            <span className="hv-inspector-event-text">{eventLineOf(event, t)}</span>
          </div>
        ))}
      </div>
    </aside>
  )
}

export function chunkRows<T>(items: readonly T[], perRow: number): T[][] {
  const rows: T[][] = []
  for (let offset = 0; offset < items.length; offset += perRow) rows.push(items.slice(offset, offset + perRow))
  return rows
}

export function AtlasFullView({ client, sessionId = '', onExit, useProjection }: AtlasViewProps & { onExit?: () => void }) {
  const { snapshot: live, t } = useSwarm(client, sessionId, 3)
  const projections = useAtlasProjections(useProjection)
  const replay = useReplay(client, live, t)
  const { snapshot, clock } = replay
  const sound = useSoundPrefs()
  const wallTime = useNow(500)
  const now = clock ? snapshot.lastAt ?? 0 : wallTime
  const replaying = !!clock
  useEffect(() => {
    if (replaying) return soundHub.silence()
  }, [replaying])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [immersed, setImmersed] = useState(!!onExit)
  function toggleImmersion() {
    if (onExit) onExit()
    else setImmersed(value => !value)
  }
  const [reportOpen, setReportOpen] = useState(false)
  const reportButton = useRef<HTMLButtonElement | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const status = statusOf(snapshot, t, now)
  const runningCount = snapshot.agents.filter(agent => agent.running).length
  const selectedAgent = selectedId === null ? undefined : snapshot.agents.find(agent => agent.id === selectedId)
  const elapsed = snapshot.firstAt === undefined ? 0 : Math.max(0, (status.anyRunning ? now : snapshot.lastAt ?? snapshot.firstAt) - snapshot.firstAt)
  const doneTasks = snapshot.tasks.filter(task => task.status === 'completed').length
  const totalTasks = snapshot.tasks.length
  const level = levelOf(Math.max(1, snapshot.peakAgents || snapshot.agents.length))
  const jar = jarStateOf(snapshot.totals.outTokens)
  const eventsPerMinute = snapshot.eventTimes.filter(time => now - time <= 60000).length
  const activeCombo = status.combo
  const moodClass = status.anyRunning ? (status.frenzy ? 'frenzy' : 'working') : snapshot.phase === 'victory' ? 'victory' : 'idle'
  const immersiveStyle: CSSProperties | undefined = immersed
    ? {
        position: 'fixed', inset: 0, width: '100vw', height: '100vh', maxHeight: 'none', minHeight: 0,
        margin: 0, zIndex: 2147482000, borderRadius: 0, overflow: 'hidden',
      }
    : undefined
  const shownTasks = snapshot.tasks.slice(0, MAX_DISPLAY_TASKS)
  const hiddenTasks = snapshot.tasks.length - shownTasks.length
  const taskRows = chunkRows(shownTasks, 6)
  const hasHistory = !clock && !!snapshot.lastAt && !status.anyRunning
  const tickerRows = snapshot.broadcasts.slice(-12).reverse()
  const latest = snapshot.broadcasts.at(-1)
  const warningItems: { key: string; tone: 'warn' | 'error'; text: string }[] = []
  for (const agent of snapshot.agents) {
    if (isStalled(agent, now)) warningItems.push({ key: `stalled-${agent.id}`, tone: 'warn', text: t('alert.stalled', { agent: agent.displayName }) })
  }
  for (const task of snapshot.tasks.filter(candidate => candidate.blocked).slice(0, 2)) {
    warningItems.push({ key: `blocked-${task.id}`, tone: 'warn', text: t('alert.blocked', { subject: truncate(task.subject, 36) }) })
  }
  const errorAlerts: { key: string; tone: 'error'; text: string }[] = []
  for (const agent of snapshot.agents) {
    for (let index = agent.recent.length - 1; index >= 0; index -= 1) {
      const recent = agent.recent[index]
      if (recent?.kind !== 'tool-end' || recent.ok !== false) continue
      if (now - recent.time > 120000) break
      errorAlerts.push({ key: `error-${agent.id}-${recent.seq}`, tone: 'error', text: t('alert.toolError', { agent: agent.displayName, tool: recent.tool ?? 'tool' }) })
      break
    }
  }
  const alerts = [...warningItems, ...errorAlerts.slice(0, 2)].slice(0, 4)

  useEffect(() => {
    if (selectedId !== null && selectedAgent === undefined) setSelectedId(null)
  }, [selectedId, selectedAgent])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || rootRef.current?.closest('[inert]') && !reportOpen) return
      if (reportOpen) {
        setReportOpen(false)
        return
      }
      if (selectedId !== null) {
        setSelectedId(null)
        return
      }
      if (immersed) {
        toggleImmersion()
        return
      }
      if (clock || replay.message) replay.exit()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [reportOpen, immersed, selectedId, clock, replay.message, onExit])

  useEffect(() => {
    if (!immersed || reportOpen) return
    const root = rootRef.current
    if (root === null) return
    const changed: HTMLElement[] = []
    for (const child of Array.from(document.body.children)) {
      if (!(child instanceof HTMLElement) || child === root) continue
      if (!child.inert) {
        child.inert = true
        changed.push(child)
      }
    }
    const focusable = (): HTMLElement[] => Array.from(root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )).filter(node => node.offsetParent !== null)
    const onTab = (event: KeyboardEvent): void => {
      if (event.key !== 'Tab') return
      const nodes = focusable()
      if (nodes.length === 0) {
        event.preventDefault()
        return
      }
      const first = nodes[0] as HTMLElement
      const last = nodes[nodes.length - 1] as HTMLElement
      const active = document.activeElement
      const inside = active !== null && root.contains(active)
      if (event.shiftKey) {
        if (active === first || !inside) {
          event.preventDefault()
          last.focus()
        }
      } else if (active === last || !inside) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onTab)
    root.focus({ preventScroll: true })
    return () => {
      window.removeEventListener('keydown', onTab)
      for (const element of changed) element.inert = false
    }
  }, [immersed, reportOpen])

  useLayoutEffect(() => {
    const root = rootRef.current
    if (root === null) return
    root.scrollTop = 0
    const scroller = root.closest('[data-conversation-scroll]')
    if (scroller !== null) scroller.scrollTop = 0
  }, [sessionId, immersed])

  const pick = useCallback((id: string | null) => {
    setSelectedId(id)
    if (id) rootRef.current?.querySelector('.hv-stage-wrap')?.scrollIntoView({ block: 'nearest' })
  }, [])
  const closeReport = useCallback(() => {
    setReportOpen(false)
    window.setTimeout(() => reportButton.current?.focus(), 0)
  }, [])

  const cards = [
    {
      key: 'honey',
      label: t('hud.label.honey'),
      value: <AnimatedNumber immediate={!!clock} value={snapshot.totals.outTokens} format={formatCompact} />,
      sub: `${t('hud.label.tokens')} ${formatCompact(snapshot.totals.inTokens + snapshot.totals.outTokens)}`,
      gold: true,
      extra: (
        <div className="hv-jar" aria-hidden="true" title={`${t('hud.label.jar')} ×${jar.jars}`}>
          <div className="hv-jar-cap" />
          <div className="hv-jar-body">
            <div className="hv-jar-liquid" style={{ height: `${Math.round(jar.fill * 100)}%` }} />
          </div>
        </div>
      ),
    },
    {
      key: 'agents',
      label: t('hud.label.agents'),
      value: <span>{runningCount}<small> / {snapshot.agents.length}</small></span>,
      sub: `${t('hud.queen')} + ${Math.max(0, snapshot.agents.length - 1)} ${t('hud.workers')}`,
    },
    {
      key: 'tools',
      label: t('hud.label.tools'),
      value: <AnimatedNumber immediate={!!clock} value={snapshot.totals.toolCalls} format={formatInt} />,
      sub: `${t('hud.label.rate')} ${formatCompact(eventsPerMinute)}${t('hud.unit.perMin').replace('{n}', '')}`,
    },
    {
      key: 'writes',
      label: t('hud.label.writes'),
      value: <AnimatedNumber immediate={!!clock} value={snapshot.totals.writeOps} format={formatInt} />,
      sub: t('hud.stat.writesHint'),
    },
    {
      key: 'tasks',
      label: t('hud.label.tasks'),
      value: totalTasks > 0 ? <span>{doneTasks}<small> / {totalTasks}</small></span> : <span>—</span>,
      sub: totalTasks > 0 ? t('hud.hive') : t('hud.stat.noBoard'),
      gold: totalTasks > 0 && doneTasks === totalTasks,
    },
    {
      key: 'errors',
      label: t('hud.label.errors'),
      value: <AnimatedNumber immediate={!!clock} value={snapshot.totals.toolErrors} format={formatInt} />,
      sub: snapshot.totals.toolErrors > 0 ? t('hud.stat.errorHint') : t('hud.stat.clean'),
      error: snapshot.totals.toolErrors > 0,
    },
  ]

  const body = (
    <div
      ref={rootRef}
      className={`hv-root hv-full hv-theme-atlas hv-mood-${moodClass}${clock ? ' is-replaying' : ''}${immersed ? ' hv-immersed' : ''}`}
      style={immersiveStyle}
      tabIndex={immersed ? -1 : undefined}
    >
      <header className="hv-top">
        <div className="hv-heading">
          <GardenMark />
          <h1 className="hv-title">{t('app.commandCenter')}</h1>
          <div className="hv-mission">
            <span className="hv-mission-name">{snapshot.title || t('common.defaultTitle')}</span>
            <span className="hv-mission-time">{formatDuration(elapsed)}</span>
          </div>
        </div>
        <div className="hv-top-right">
          <span className={`hv-phase is-${status.tone}`} role="status" aria-live="polite">
            {clock ? t('replay.title') : status.label}
          </span>
          {!clock && !replay.message && (
            <button type="button" className="hv-pillbtn is-replay" title={t('replay.title')} aria-label={t('replay.title')}
              disabled={!live.agents.length} onClick={() => { pick(null); void replay.start() }}>
              <GardenIcon name="replay" /><span>{t('replay.start')}</span>
            </button>
          )}
          {!clock && <button
            type="button"
            className={`hv-pillbtn${sound.enabled ? ' is-on' : ''}`}
            onClick={() => soundHub.toggle()}
            aria-pressed={sound.enabled}
            aria-label={t('hud.soundAria')}
            title={t('hud.soundAria')}
          >
            {sound.enabled ? <IconSound size={15} /> : <IconSoundOff size={15} />}
          </button>}
          {!clock && <SettingsButton t={t} />}
          {!clock && <button ref={reportButton} type="button" className="hv-pillbtn is-report" onClick={() => setReportOpen(true)} aria-label={t('hud.viewReport')} title={t('hud.viewReport')}>
            <IconScroll size={15} />
            <span>{t('hud.viewReport')}</span>
          </button>}
          <button
            type="button"
            className="hv-pillbtn"
            onClick={toggleImmersion}
            aria-pressed={immersed}
            aria-label={immersed ? t('hud.exitFullscreen') : t('hud.fullscreen')}
            title={immersed ? t('hud.exitFullscreen') : t('hud.fullscreen')}
          >
            {immersed ? <IconCollapse size={15} /> : <IconExpand size={15} />}
          </button>
        </div>
      </header>
      {alerts.length > 0 ? (
        <div className="hv-alerts" role="status" aria-live="polite">
          {alerts.map(item => (
            <span key={item.key} className={`hv-alert is-${item.tone}`}><i aria-hidden="true" />{item.text}</span>
          ))}
        </div>
      ) : null}

      <main className="hv-main">
        <div className="hv-stage-wrap">
        <section className={`hv-stage${status.frenzy ? ' is-frenzy' : ''}`} aria-label={t('app.commandCenter')}>
          <GardenView snapshot={snapshot} clock={clock} compact={false} selectedId={selectedId} onPick={pick} t={t} />
          {activeCombo > 0 && status.anyRunning ? <div className="hv-combo is-live" title={t('hud.comboHint')}>
            <span className="hv-combo-label">{t('hud.label.combo')}</span>
            <strong className="hv-combo-value">×{activeCombo}</strong>
            {status.frenzy ? <span className="hv-combo-tag">{t('hud.status.frenzy')}</span> : null}
          </div> : jar.jars > 0 ? <div className="hv-combo hv-harvest">
            <GardenIcon name="honey" /><span>{t('hud.label.jar')}</span><strong>×{jar.jars}</strong>
          </div> : null}
          <div className="hv-stage-chips">
            <span className="hv-garden-name">{t('atlas.name')}</span>
            <span className="hv-badge is-level">Lv.{level.level} · {t(level.key)}</span>
            <Badges snapshot={snapshot} t={t} now={now} />
          </div>
        </section>
        {selectedAgent !== undefined ? (
          <AtlasInspector
            agent={selectedAgent}
            detail={selectedAgent.id === sessionId && !clock ? projections : undefined}
            projectionLive={selectedAgent.id === sessionId && !clock}
            t={t}
            now={now}
            onClose={() => setSelectedId(null)}
          />
        ) : null}
        </div>

        <ReplayBar replay={replay} t={t} />
        <div className={`hv-latest is-${latest?.tone ?? 'idle'}`}>
          <span className="hv-latest-label"><i className="hv-feed-dot" aria-hidden="true" />{t('hud.ticker')}</span>
          <p className="hv-latest-text">{latest?.text ?? gardenNote(snapshot, t)}</p>
          {latest !== undefined ? <time className="hv-latest-time">{clockOf(latest.time)}</time> : null}
        </div>

        <section className="hv-hud" aria-label="stats">
          {cards.map(card => (
            <div key={card.key} className={`hv-stat${card.gold === true ? ' is-gold' : ''}${card.error === true ? ' is-error' : ''}`}>
              <div className="hv-stat-label"><GardenIcon name={card.key} />{card.label}</div>
              <div className="hv-stat-value">{card.value}</div>
              <div className="hv-stat-sub">{card.sub}</div>
              {card.extra}
            </div>
          ))}
        </section>

        <AtlasBoard
          snapshot={snapshot}
          projections={projections}
          projectedAgentId={sessionId}
          selectedId={selectedId}
          replaying={clock !== null}
          onPick={pick}
          t={t}
          now={now}
        />

        <div className="hv-lower">
          <section className="hv-panel hv-board" aria-label={t(totalTasks ? 'theme.tasks' : 'theme.members')}>
            <header className="hv-panel-head">
              <div className="hv-panel-title"><GardenIcon name={totalTasks ? 'tasks' : 'agents'} />{t(totalTasks ? 'theme.tasks' : 'theme.members')}</div>
              <div className="hv-panel-meta">
                {totalTasks > 0 ? <span>{doneTasks} / {totalTasks}</span> : null}
                {totalTasks > 0 ? (
                  <span className="hv-progress" aria-hidden="true"><i style={{ width: `${totalTasks > 0 ? Math.round(doneTasks / totalTasks * 100) : 0}%` }} /></span>
                ) : null}
              </div>
            </header>
            {totalTasks > 0 ? <div className="hv-crew">
              <span className="hv-crew-label">{t('hud.crew')}</span>
              {snapshot.agents.map(agent => (
                <button
                  type="button"
                  key={agent.id}
                  className={`hv-crew-chip${selectedId === agent.id ? ' is-selected' : ''}`}
                  onClick={() => pick(agent.id)}
                  title={t('hud.inspector.openAgent', { name: agent.displayName })}
                  aria-label={t('hud.inspector.openAgent', { name: agent.displayName })}
                >
                  <i style={{ background: `hsl(${agent.hue} 92% 64%)` }} aria-hidden="true" />
                  <span>{agent.displayName}</span>
                  {agent.running ? <b className="hv-crew-running" aria-hidden="true" /> : null}
                </button>
              ))}
            </div> : null}
            {totalTasks === 0 ? (
              <div className="hv-garden-roster">
                {snapshot.agents.map(agent => (
                  <button type="button" key={agent.id} onClick={() => pick(agent.id)}>
                    <GardenMark />
                    <strong>{agent.displayName}</strong>
                    <span>{formatCompact(agent.tokensOut)} tokens</span>
                    <span className={agent.running ? 'is-working' : ''}>{t(agent.failed ? 'hud.inspector.state.failed' : isStalled(agent, now) ? 'hud.inspector.state.stalled' : agent.running ? 'theme.running' : 'hud.inspector.state.idle')}</span>
                    <IconArrow size={14} />
                  </button>
                ))}
              </div>
            ) : (
              <>
                <div className="hv-comb">
                  {taskRows.map((row, rowIndex) => (
                    <div key={`task-row-${rowIndex}`} className="hv-comb-row">
                      {row.map((task, columnIndex) => {
                        const index = rowIndex * 6 + columnIndex
                        return (
                          <div
                            key={task.id}
                            className={`hv-cell is-${task.blocked ? 'blocked' : task.status}`}
                            title={taskTitleOf(task, t)}
                            aria-label={taskTitleOf(task, t)}
                          >
                            <span className="hv-cell-inner">
                              <span className="hv-cell-index">{String(index + 1).padStart(2, '0')}</span>
                              <span className="hv-cell-subject">{task.subject}</span>
                              <span className="hv-cell-owner">{task.ownerName !== undefined ? task.ownerName : task.blocked ? '⏸' : '·'}</span>
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  ))}
                </div>
                {hiddenTasks > 0 ? <div className="hv-board-more">{t('hud.moreTasks', { count: hiddenTasks })}</div> : null}
              </>
            )}
          </section>

          <section className="hv-panel hv-feed" aria-label={t('hud.ticker')}>
            <header className="hv-panel-head">
              <div className="hv-panel-title"><GardenIcon name="feed" />{t('theme.feed')}</div>
            </header>
            {tickerRows.length === 0 && hasHistory ? (
              <div className="hv-invite">
                <p>{t('replay.summary', { count: snapshot.agents.length, tools: snapshot.totals.toolCalls, honey: formatCompact(snapshot.totals.outTokens) })}</p>
                <button type="button" className="hv-pillbtn is-replay" disabled={!!replay.message} onClick={() => {
                  pick(null)
                  rootRef.current?.scrollTo({ top: 0 })
                  void replay.start()
                }}><GardenIcon name="replay" />{t('replay.invite')}</button>
              </div>
            ) : tickerRows.length === 0 ? (
              <div className="hv-empty">
                <div>{status.anyRunning ? gardenNote(snapshot, t) : t('hud.tickerEmpty')}</div>
              </div>
            ) : (
              <ol className="hv-feed-list">
                {tickerRows.map(row => (
                  <li key={row.id} className={`hv-feed-row is-${row.tone}`}>
                    <time className="hv-feed-time">{clockOf(row.time)}</time>
                    <i className="hv-feed-dot" aria-hidden="true" />
                    <span className="hv-feed-text">{row.text}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      </main>
      <footer className="hv-foot">
        <span><i className="hv-foot-dot" />{t(clock ? 'replay.footer' : 'hud.footer')}</span>
        <span className="hv-foot-right">{snapshot.bestCombo > 0 && <>{t('hud.label.best')} ×{snapshot.bestCombo} · </>}{t('hud.label.jar')} ×{jar.jars}</span>
      </footer>
    </div>
  )

  const report = reportOpen ? createPortal(
    <ReportOverlay snapshot={snapshot} t={t} onClose={closeReport} returnFocus={reportButton} rich />,
    document.body,
  ) : null

  if (immersed) {
    return createPortal(<Fragment>{body}{report}</Fragment>, document.body)
  }
  return <Fragment>{body}{report}</Fragment>
}

export function AtlasMiniView({ client, sessionId = '', useProjection }: AtlasViewProps) {
  const { snapshot, t } = useSwarm(client, sessionId, 1)
  const projections = useAtlasProjections(useProjection)
  const sound = useSoundPrefs()
  const now = useNow(1000)
  const [expanded, setExpanded] = useState(false)
  const openButton = useRef<HTMLButtonElement>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const inspector = snapshot.agents.find(agent => agent.id === picked)
  const status = statusOf(snapshot, t, now)
  const latest = snapshot.broadcasts.at(-1)
  const doneTasks = snapshot.tasks.filter(task => task.status === 'completed').length
  const totalTasks = snapshot.tasks.length
  const speed = snapshot.eventTimes.filter(time => now - time <= 8000).length
  const jar = jarStateOf(snapshot.totals.outTokens)
  const level = levelOf(Math.max(1, snapshot.peakAgents || snapshot.agents.length))
  const runningCount = snapshot.agents.filter(agent => agent.running).length
  const moodClass = status.anyRunning ? (status.frenzy ? 'frenzy' : 'working') : snapshot.phase === 'victory' ? 'victory' : 'idle'
  const focusAgent = snapshot.agents.find(agent => agent.id === sessionId) ?? snapshot.agents.find(agent => agent.isLead)
  const focusFacts = focusAgent === undefined ? undefined : contextFactsOf(focusAgent, projections, sessionId)
  const focusPercent = focusFacts?.percent === undefined ? undefined : clamp(focusFacts.percent, 0, 100)
  return (
    <div className={`hv-root hv-mini hv-theme-atlas hv-mood-${moodClass}`} onKeyDown={event => { if (event.key === 'Escape') setPicked(null) }}>
      <header className="hv-mini-head">
        <div className="hv-mini-brand">
          <GardenMark />
          <span className="hv-mini-title">{t('app.commandCenter')}</span>
          <span className={`hv-mini-phase is-${status.tone}`}><i />{status.label}</span>
        </div>
        <button
          type="button"
          className={`hv-icon-btn${sound.enabled ? ' is-on' : ''}`}
          onClick={() => soundHub.toggle()}
          aria-pressed={sound.enabled}
          aria-label={t('hud.soundAria')}
          title={t('hud.soundAria')}
        >
          {sound.enabled ? <IconSound size={15} /> : <IconSoundOff size={15} />}
        </button>
        <SettingsButton t={t} className="hv-icon-btn" />
      </header>
      <div className="hv-mini-stage">
        <GardenView snapshot={snapshot} clock={null} compact selectedId={picked} onPick={setPicked} t={t} />
        {status.combo > 0 && status.anyRunning && <div className="hv-mini-combo is-live">
          <span>×{status.combo}</span>
          <small>{status.frenzy ? t('hud.status.frenzy') : t('hud.label.combo')}</small>
        </div>}
        <div className="hv-mini-heat" aria-hidden="true">
          {Array.from({ length: 8 }).map((_, index) => (
            <i key={index} className={index < clamp(Math.round(speed / 2), 0, 8) ? 'is-on' : ''} />
          ))}
        </div>
      </div>
      {inspector && (
        <AtlasInspector
          agent={inspector}
          detail={inspector.id === sessionId ? projections : undefined}
          projectionLive={inspector.id === sessionId}
          t={t}
          now={now}
          onClose={() => setPicked(null)}
        />
      )}
      <div className="hv-mini-stats">
        <div className="hv-mini-stat is-honey">
          <span>{t('hud.label.honey')}</span>
          <strong><AnimatedNumber value={snapshot.totals.outTokens} format={formatCompact} /></strong>
          <div className="hv-mini-jar" aria-hidden="true"><i style={{ width: `${Math.round(jar.fill * 100)}%` }} /></div>
        </div>
        <div className="hv-mini-stat">
          <span>{t('hud.label.agents')}</span>
          <strong>{runningCount} / {snapshot.agents.length}</strong>
          <small>{t(level.key)} · Lv.{level.level}</small>
        </div>
        <div className="hv-mini-stat">
          <span>{t('hud.label.tools')}</span>
          <strong><AnimatedNumber value={snapshot.totals.toolCalls} format={formatInt} /></strong>
          <small>{formatInt(snapshot.totals.writeOps)} {t('hud.label.writes')}</small>
        </div>
        <div className="hv-mini-stat">
          <span>{t('hud.label.tasks')}</span>
          <strong>{totalTasks > 0 ? `${doneTasks}/${totalTasks}` : '—'}</strong>
          <small>{totalTasks > 0 ? t('hud.hive') : snapshot.agents.length > 1 ? t('hud.stat.noBoard') : t('report.noTasks')}</small>
        </div>
      </div>
      {focusFacts?.window !== undefined ? (
        <div className="hv-mini-comb" title={t('atlas.mini.context')}>
          <span className="hv-mini-comb-label">
            <i aria-hidden="true" />
            {t('atlas.mini.context')}
          </span>
          <span className="hv-mini-comb-bar" aria-hidden="true"><i style={{ width: `${focusPercent ?? 0}%` }} /></span>
          <strong>{focusPercent === undefined ? '—' : `${focusPercent.toFixed(focusPercent < 10 ? 1 : 0)}%`}</strong>
          <small>{formatCompact(focusFacts.used ?? 0)} / {formatCompact(focusFacts.window)}</small>
        </div>
      ) : null}
      <div className={`hv-mini-ticker is-${latest?.tone ?? 'idle'}`}>
        {latest !== undefined ? (
          <>
            <i className="hv-feed-dot" aria-hidden="true" />
            <p>{latest.text}</p>
            <time>{clockOf(latest.time)}</time>
          </>
        ) : (
          <p>{gardenNote(snapshot, t)}</p>
        )}
      </div>
      <button type="button" className="hv-mini-open" ref={openButton} onClick={() => setExpanded(true)}>
        <span>{t('hud.sidebar.open')}</span>
        <IconArrow size={15} />
      </button>
      {expanded && <AtlasFullView client={client} sessionId={sessionId} useProjection={useProjection} onExit={() => {
        setExpanded(false)
        requestAnimationFrame(() => openButton.current?.focus())
      }} />}
    </div>
  )
}

export const HIVE_CARD_JAR = JAR_CAPACITY
