import { createElement as h, useState } from 'react'
import type { HiveAgentView, SwarmSnapshot, Translate } from '../model'
import { clamp, formatCompact, formatDuration, formatInt, truncate } from '../utils'
import {
  archetypeKeyOf,
  cacheHitPercentOfAgent,
  cacheHitPercentOfTotals,
  compactionEventsOf,
  contextFactsOf,
  familyFilesOf,
  familyMessagesOf,
  flattenLineage,
  lineageOf,
  pressureSeriesOf,
  readOutline,
  type AtlasProjectionValues,
  type ContextFacts,
  type SessionStatsValue,
  type OutlineTurn,
  type GoalValue,
} from '../atlas'

export type AtlasTab = 'comb' | 'field' | 'waggle' | 'chronicle'

const ATLAS_TABS: readonly AtlasTab[] = ['comb', 'field', 'waggle', 'chronicle']
const COMB_CELLS = 48

function pct(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—'
  if (value >= 100) return `${Math.round(value)}%`
  return `${value.toFixed(value < 10 ? 1 : 0)}%`
}

function clockOf(time: number): string {
  try {
    return new Date(time).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
  } catch {
    return ''
  }
}

type CellKind = 'free' | 'system' | 'tools' | 'message' | 'used'

function combCellsOf(facts: ContextFacts): CellKind[] {
  if (facts.percent === undefined) return Array<CellKind>(COMB_CELLS).fill('free')
  const filled = clamp(Math.round(facts.percent / 100 * COMB_CELLS), 0, COMB_CELLS)
  const out = Array<CellKind>(COMB_CELLS).fill('free')
  if (facts.breakdown === undefined) {
    for (let i = 0; i < filled; i += 1) out[i] = 'used'
    return out
  }
  const { system, tools, message } = facts.breakdown
  const sum = system + tools + message
  if (sum <= 0) {
    for (let i = 0; i < filled; i += 1) out[i] = 'used'
    return out
  }
  const sysN = Math.min(filled, Math.round(filled * system / sum))
  const toolsN = Math.min(filled - sysN, Math.round(filled * tools / sum))
  let cursor = 0
  for (let i = 0; i < sysN; i += 1) out[cursor++] = 'system'
  for (let i = 0; i < toolsN; i += 1) out[cursor++] = 'tools'
  while (cursor < filled) out[cursor++] = 'message'
  return out
}

function FlowerGlyph({ size, tone }: { size: number; tone: number }) {
  return (
    <svg className="hv-flower-glyph" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path d="M16 17v12" stroke={`hsl(${tone} 45% 42%)`} strokeWidth="1.6" strokeLinecap="round" />
      <g fill={`hsl(${tone} 82% 76%)`} stroke={`hsl(${tone} 68% 52%)`} strokeWidth="0.8">
        <ellipse cx="16" cy="7.5" rx="4" ry="5.4" />
        <ellipse cx="23.2" cy="12.6" rx="4" ry="5.4" transform="rotate(72 23.2 12.6)" />
        <ellipse cx="20.5" cy="20.8" rx="4" ry="5.4" transform="rotate(144 20.5 20.8)" />
        <ellipse cx="11.5" cy="20.8" rx="4" ry="5.4" transform="rotate(216 11.5 20.8)" />
        <ellipse cx="8.8" cy="12.6" rx="4" ry="5.4" transform="rotate(288 8.8 12.6)" />
      </g>
      <circle cx="16" cy="14.4" r="3.4" fill={`hsl(${tone} 88% 55%)`} />
    </svg>
  )
}

interface AtlasBoardProps {
  snapshot: SwarmSnapshot
  projections: AtlasProjectionValues
  projectedAgentId: string
  selectedId: string | null
  replaying: boolean
  onPick: (id: string | null) => void
  t: Translate
  now: number
}

export function AtlasBoard({ snapshot, projections, projectedAgentId, selectedId, replaying, onPick, t, now }: AtlasBoardProps) {
  const [tab, setTab] = useState<AtlasTab>('comb')
  const files = familyFilesOf(snapshot.agents)
  const messages = familyMessagesOf(snapshot.agents)
  const compactions = compactionEventsOf(snapshot.agents)
  const selected = snapshot.agents.find(agent => agent.id === selectedId)
  const liveValues = replaying ? {} : projections

  const tabCounts: Record<AtlasTab, string | undefined> = {
    comb: undefined,
    field: files.length > 0 ? String(files.length) : undefined,
    waggle: messages.length > 0 ? String(messages.length) : undefined,
    chronicle: snapshot.totals.compactions > 0 ? String(snapshot.totals.compactions) : undefined,
  }

  return (
    <section className="hv-atlas" aria-label={t('atlas.name')}>
      <header className="hv-atlas-head">
        <div className="hv-atlas-headline">
          <span className="hv-atlas-kicker">{t('atlas.kicker')}</span>
          <h2 className="hv-atlas-title">{t('atlas.name')}</h2>
          <p className="hv-atlas-sub">{t('atlas.subtitle')}</p>
        </div>
        <div className="hv-atlas-tabs" role="tablist" aria-label={t('atlas.tabs')}>
          {ATLAS_TABS.map(id => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`hv-atlas-tab-${id}`}
              aria-selected={tab === id}
              aria-controls={`hv-atlas-panel-${id}`}
              className={`hv-atlas-tab${tab === id ? ' is-active' : ''}`}
              onClick={() => setTab(id)}
            >
              <span>{t(`atlas.tab.${id}`)}</span>
              {tabCounts[id] !== undefined ? <b>{tabCounts[id]}</b> : null}
            </button>
          ))}
        </div>
      </header>

      <div
        className={`hv-atlas-panel is-${tab}`}
        id={`hv-atlas-panel-${tab}`}
        role="tabpanel"
        aria-labelledby={`hv-atlas-tab-${tab}`}
      >
        {tab === 'comb' ? (
          <CombPanel snapshot={snapshot} projections={liveValues} projectedAgentId={projectedAgentId}
            selectedId={selectedId} replaying={replaying} onPick={onPick} t={t} />
        ) : null}
        {tab === 'field' ? <FieldPanel files={files} agents={snapshot.agents} t={t} /> : null}
        {tab === 'waggle' ? <WagglePanel messages={messages} snapshot={snapshot} selected={selected} t={t} /> : null}
        {tab === 'chronicle' ? (
          <ChroniclePanel snapshot={snapshot} projections={liveValues} projectedAgentId={projectedAgentId}
            selected={selected} replaying={replaying} compactions={compactions} t={t} />
        ) : null}
      </div>
      <p className="hv-atlas-note">{t('atlas.note')}</p>
    </section>
  )
}

function CombPanel({ snapshot, projections, projectedAgentId, selectedId, replaying, onPick, t }: {
  snapshot: SwarmSnapshot
  projections: AtlasProjectionValues
  projectedAgentId: string
  selectedId: string | null
  replaying: boolean
  onPick: (id: string | null) => void
  t: Translate
}) {
  const agents = snapshot.agents
  const fallback = agents.find(agent => agent.id === projectedAgentId) ?? agents.find(agent => agent.isLead) ?? agents[0]
  const detail = (selectedId !== null ? agents.find(agent => agent.id === selectedId) : undefined) ?? fallback
  if (detail === undefined) return <div className="hv-atlas-empty">{t('atlas.comb.empty')}</div>
  const facts = contextFactsOf(detail, replaying ? {} : projections, replaying ? undefined : projectedAgentId)
  const cells = combCellsOf(facts)
  const cache = cacheHitPercentOfAgent(detail)
  const familyCache = cacheHitPercentOfTotals(snapshot.totals)
  const remaining = facts.window !== undefined && facts.used !== undefined ? Math.max(0, facts.window - facts.used) : undefined
  const over = facts.percent !== undefined && facts.percent > 100
  const breakdown = facts.breakdown
  const legend: Array<{ key: CellKind; label: string; value: number | undefined }> = [
    { key: 'system', label: t('atlas.comb.system'), value: breakdown?.system },
    { key: 'tools', label: t('atlas.comb.tools'), value: breakdown?.tools },
    { key: 'message', label: t('atlas.comb.message'), value: breakdown?.message },
    { key: 'free', label: t('atlas.comb.free'), value: remaining },
  ]
  return (
    <div className="hv-ctx">
      <div className="hv-ctx-focus">
        <div className="hv-ctx-focushead">
          <span className="hv-ctx-hue" style={{ background: `hsl(${detail.hue} 92% 64%)` }} aria-hidden="true" />
          <div className="hv-ctx-focusname">
            <strong>{detail.displayName}</strong>
            <span>
              {t(`atlas.archetype.${archetypeKeyOf(detail)}`)}
              {detail.model !== undefined ? ` · ${detail.model}` : ''}
              {detail.id === projectedAgentId ? ` · ${t('atlas.comb.current')}` : ''}
            </span>
          </div>
        </div>
        <div className="hv-ctx-figures">
          <div className={`hv-ctx-score${over ? ' is-over' : ''}`}>
            <strong>{pct(facts.percent)}</strong>
            <span>
              {facts.used === undefined ? '—' : formatCompact(facts.used)}
              {' / '}
              {facts.window === undefined ? '—' : formatCompact(facts.window)}
            </span>
            {over ? <em>{t('atlas.comb.over')}</em> : null}
          </div>
          <div className="hv-ctx-grid" role="img" aria-label={`${t('atlas.comb.title')} · ${detail.displayName} · ${pct(facts.percent)}`}>
            {cells.map((kind, index) => (
              <i key={index} className={`hv-ctx-cell is-${kind}`} title={`${t('atlas.comb.title')} · ${detail.displayName} · ${pct(facts.percent)}`} />
            ))}
          </div>
          <div className="hv-ctx-legend" aria-label={t('atlas.comb.legend')}>
            {legend.map(item => (
              <span key={item.key} className={`hv-ctx-legend-item is-${item.key}`}>
                <i aria-hidden="true" />
                <span>{item.label}</span>
                <b>{item.value === undefined ? '—' : formatCompact(item.value)}</b>
              </span>
            ))}
          </div>
        </div>
        {facts.window === undefined
          ? <p className="hv-atlas-hint">{t('atlas.comb.noWindow')}</p>
          : breakdown === undefined
            ? <p className="hv-atlas-hint">{t('atlas.comb.noBreakdown')}</p>
            : <p className="hv-atlas-hint">{t('atlas.comb.breakdownHint')}</p>}
      </div>
      <div className="hv-ctx-side">
        <dl className="hv-ctx-stats">
          <div><dt>{t('atlas.comb.used')}</dt><dd>{facts.used === undefined ? '—' : formatInt(facts.used)}</dd></div>
          <div><dt>{t('atlas.comb.window')}</dt><dd>{facts.window === undefined ? '—' : formatInt(facts.window)}</dd></div>
          <div><dt>{t('atlas.comb.cache')}</dt><dd>{pct(cache)}</dd></div>
          <div><dt>{t('atlas.comb.reasoning')}</dt><dd>{formatInt(detail.reasoningTokens)}</dd></div>
          <div><dt>{t('atlas.comb.compactions')}</dt><dd>{formatInt(detail.compactions)}</dd></div>
          <div><dt>{t('atlas.comb.reclaimed')}</dt><dd>{formatCompact(detail.reclaimedTokens)}</dd></div>
        </dl>
        <div className="hv-ctx-familycache">
          <span>{t('atlas.comb.familyCache')}</span>
          <strong>{pct(familyCache)}</strong>
        </div>
      </div>
      <div className="hv-ctx-list">
        <div className="hv-ctx-listtitle">{t('atlas.comb.members')}</div>
        {agents.map(agent => {
          const rowFacts = contextFactsOf(agent, replaying ? {} : projections, replaying ? undefined : projectedAgentId)
          const width = rowFacts.percent === undefined ? 0 : clamp(rowFacts.percent, 0, 100)
          return (
            <button
              key={agent.id}
              type="button"
              className={`hv-ctx-agent${agent.id === detail.id ? ' is-active' : ''}`}
              aria-pressed={agent.id === detail.id}
              onClick={() => onPick(agent.id)}
            >
              <span className="hv-ctx-agent-name">
                <i style={{ background: `hsl(${agent.hue} 92% 64%)` }} aria-hidden="true" />
                {agent.displayName}
              </span>
              <span className="hv-ctx-agent-bar" aria-hidden="true"><i style={{ width: `${width}%` }} /></span>
              <span className="hv-ctx-agent-pct">{pct(rowFacts.percent)}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function FieldPanel({ files, agents, t }: { files: ReturnType<typeof familyFilesOf>; agents: readonly HiveAgentView[]; t: Translate }) {
  const totalReads = files.reduce((sum, file) => sum + file.reads, 0)
  const totalWrites = files.reduce((sum, file) => sum + file.writes, 0)
  const peak = files.reduce((max, file) => Math.max(max, file.reads + file.writes * 2), 0)
  const hueOf = (path: string): number => {
    let hash = 0
    for (let i = 0; i < path.length; i += 1) hash = (hash * 31 + path.charCodeAt(i)) >>> 0
    return [28, 42, 150, 196, 268, 330][hash % 6] ?? 42
  }
  const nameOf = (id: string): string => agents.find(agent => agent.id === id)?.displayName ?? id
  if (files.length === 0) {
    return (
      <div className="hv-atlas-empty">
        <strong>{t('atlas.field.empty')}</strong>
        <p>{t('atlas.field.note')}</p>
      </div>
    )
  }
  return (
    <div className="hv-field">
      <div className="hv-field-summary">
        <strong>{t('atlas.field.summary', { files: files.length, reads: totalReads, writes: totalWrites })}</strong>
        <span>{t('atlas.field.lead')}</span>
      </div>
      <ol className="hv-field-list">
        {files.slice(0, 12).map((file, index) => {
          const score = file.reads + file.writes * 2
          const size = 26 + Math.round((peak > 0 ? score / peak : 0) * 22)
          const total = Math.max(1, file.reads + file.writes)
          return (
            <li key={file.path} className="hv-field-row">
              <span className="hv-field-rank">{String(index + 1).padStart(2, '0')}</span>
              <FlowerGlyph size={size} tone={hueOf(file.path)} />
              <span className="hv-field-main">
                <span className="hv-field-name">{file.name}</span>
                <span className="hv-field-path" title={file.path}>{file.path}</span>
              </span>
              <span className="hv-field-tally">
                <span className="hv-field-count is-read">{t('atlas.field.reads')} {file.reads}</span>
                <span className="hv-field-count is-write">{t('atlas.field.writes')} {file.writes}</span>
              </span>
              <span className="hv-field-bar" aria-hidden="true">
                <i className="is-read" style={{ width: `${file.reads / total * 100}%` }} />
                <i className="is-write" style={{ width: `${file.writes / total * 100}%` }} />
              </span>
              <span className="hv-field-owners" title={file.agents.map(nameOf).join(' · ')}>
                {file.agents.slice(0, 3).map((id, position) => (
                  <i key={id} style={{ marginLeft: position === 0 ? 0 : -5 }} aria-hidden="true" />
                ))}
              </span>
            </li>
          )
        })}
      </ol>
      <p className="hv-atlas-hint">{t('atlas.field.note')}</p>
    </div>
  )
}

function WagglePanel({ messages, snapshot, selected, t }: {
  messages: ReturnType<typeof familyMessagesOf>
  snapshot: SwarmSnapshot
  selected: HiveAgentView | undefined
  t: Translate
}) {
  const root = snapshot.agents.find(agent => agent.isLead) ?? snapshot.agents[0]
  const lineage = flattenLineage(lineageOf(snapshot.agents, root?.id ?? snapshot.sessionId))
  const agentOf = (id: string): HiveAgentView | undefined => snapshot.agents.find(agent => agent.id === id)
  return (
    <div className="hv-waggle">
      <div className="hv-waggle-col">
        <h3 className="hv-waggle-title">{t('atlas.waggle.messages')}<span>{messages.length}</span></h3>
        {messages.length === 0 ? (
          <div className="hv-atlas-empty"><strong>{t('atlas.waggle.empty')}</strong><p>{t('atlas.waggle.emptyHint')}</p></div>
        ) : (
          <ol className="hv-waggle-list">
            {messages.slice(0, 10).map(message => {
              const from = agentOf(message.fromId)
              const to = message.to === undefined ? undefined : snapshot.agents.find(agent => agent.displayName === message.to || agent.id === message.to)
              return (
                <li key={`${message.fromId}-${message.seq}`} className="hv-waggle-row">
                  <div className="hv-waggle-route">
                    <span className="hv-waggle-from">
                      <i style={{ background: `hsl(${from?.hue ?? 38} 92% 64%)` }} aria-hidden="true" />
                      {message.from}
                    </span>
                    <span className="hv-waggle-arrow" aria-hidden="true">⟶</span>
                    <span className="hv-waggle-to">
                      {to !== undefined
                        ? <><i style={{ background: `hsl(${to.hue} 92% 64%)` }} aria-hidden="true" />{to.displayName}</>
                        : message.to ?? t('atlas.waggle.unknown')}
                    </span>
                    <time className="hv-waggle-time">{clockOf(message.time)}</time>
                  </div>
                  {message.text !== undefined ? <p className="hv-waggle-text">{message.text}</p> : null}
                </li>
              )
            })}
          </ol>
        )}
      </div>
      <div className="hv-waggle-col">
        <h3 className="hv-waggle-title">{t('atlas.waggle.lineage')}<span>{snapshot.agents.length}</span></h3>
        <ol className="hv-lineage" aria-label={t('atlas.waggle.lineage')}>
          {lineage.map(node => (
            <li
              key={node.agent.id}
              className={`hv-lineage-row${node.agent.id === selected?.id ? ' is-active' : ''}`}
              style={{ paddingLeft: `${node.depth * 18}px` }}
            >
              <span className="hv-lineage-branch" aria-hidden="true">{node.depth === 0 ? '♛' : '↳'}</span>
              <i className="hv-lineage-dot" style={{ background: `hsl(${node.agent.hue} 92% 64%)` }} aria-hidden="true" />
              <span className="hv-lineage-name">{node.agent.displayName}</span>
              {node.agent.running ? <b className="hv-lineage-live">{t('atlas.waggle.running')}</b> : null}
              <span className="hv-lineage-role">{t(`atlas.archetype.${archetypeKeyOf(node.agent)}`)}</span>
              {node.agent.label !== undefined ? <span className="hv-lineage-label">{node.agent.label}</span> : null}
            </li>
          ))}
        </ol>
        <p className="hv-atlas-hint">{t('atlas.waggle.lineageHint')}</p>
      </div>
    </div>
  )
}

function timingValue(value: number | undefined, fallback: string): string {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return fallback
  if (value < 1000) return `${Math.round(value)} ms`
  const seconds = value / 1000
  if (seconds < 60) return `${seconds.toFixed(1)} s`
  return `${Math.floor(seconds / 60)}m${String(Math.round(seconds % 60)).padStart(2, '0')}s`
}

function ChroniclePanel({ snapshot, projections, projectedAgentId, selected, replaying, compactions, t }: {
  snapshot: SwarmSnapshot
  projections: AtlasProjectionValues
  projectedAgentId: string
  selected: HiveAgentView | undefined
  replaying: boolean
  compactions: ReturnType<typeof compactionEventsOf>
  t: Translate
}) {
  const stats: SessionStatsValue | undefined = replaying ? undefined : projections.stats
  const outline: OutlineTurn[] = replaying ? [] : readOutline(projections.outline)
  const goal: GoalValue | null | undefined = replaying ? undefined : projections.goal
  const focus = selected ?? snapshot.agents.find(agent => agent.id === projectedAgentId) ?? snapshot.agents.find(agent => agent.isLead) ?? snapshot.agents[0]
  const series = pressureSeriesOf(focus)
  const peak = series.reduce((max, point) => Math.max(max, point.pressure), 0)
  const window = focus?.contextWindow
  const ttft = stats !== undefined && stats.ttftSteps !== undefined && stats.ttftSteps > 0 && stats.ttftMs !== undefined ? stats.ttftMs / stats.ttftSteps : undefined
  const speed = stats !== undefined && stats.decodeMs !== undefined && stats.decodeMs > 0 && stats.decodeTokens !== undefined ? stats.decodeTokens / stats.decodeMs * 1000 : undefined
  const phaseKey = goal?.goal?.phase
  return (
    <div className="hv-chronicle">
      <div className="hv-chronicle-stats">
        <div><span>{t('atlas.chronicle.turns')}</span><strong>{formatInt(snapshot.totals.turns)}</strong></div>
        <div><span>{t('atlas.chronicle.steps')}</span><strong>{formatInt(snapshot.totals.steps)}</strong></div>
        <div><span>{t('atlas.chronicle.compactions')}</span><strong>{formatInt(snapshot.totals.compactions)}</strong></div>
        <div><span>{t('atlas.chronicle.reclaimed')}</span><strong>{formatCompact(snapshot.totals.reclaimedTokens)}</strong></div>
      </div>

      {!replaying ? (
        <section className="hv-chronicle-block is-wide">
          <h3 className="hv-chronicle-title">{t('atlas.chronicle.timing')}</h3>
          {stats === undefined ? <p className="hv-atlas-hint">{t('atlas.chronicle.noStats')}</p> : (
            <div className="hv-chronicle-timing">
              <div><span>{t('atlas.chronicle.ttft')}</span><strong>{timingValue(ttft, '—')}</strong></div>
              <div><span>{t('atlas.chronicle.speed')}</span><strong>{speed === undefined ? '—' : `${speed.toFixed(1)} tok/s`}</strong></div>
              <div><span>{t('atlas.chronicle.llm')}</span><strong>{stats.llmMs === undefined || stats.llmMs <= 0 ? '—' : formatDuration(stats.llmMs)}</strong></div>
              <div><span>{t('atlas.chronicle.tool')}</span><strong>{stats.toolMs === undefined || stats.toolMs <= 0 ? '—' : formatDuration(stats.toolMs)}</strong></div>
            </div>
          )}
        </section>
      ) : null}

      {!replaying ? (
        <section className="hv-chronicle-block">
          <h3 className="hv-chronicle-title">{t('atlas.chronicle.chapters')}<span>{outline.length}</span></h3>
          {outline.length === 0 ? <p className="hv-atlas-hint">{t('atlas.chronicle.noChapters')}</p> : (
            <ol className="hv-chapters">
              {outline.slice(-6).reverse().map(turn => (
                <li key={turn.seq} className="hv-chapter">
                  <div className="hv-chapter-no">{t('atlas.chronicle.turnNo', { n: turn.turn })}</div>
                  <div className="hv-chapter-line is-prompt">
                    <span>{t('atlas.chronicle.prompt')}</span>
                    <p>{turn.prompt || t('atlas.chronicle.emptyChapter')}</p>
                  </div>
                  <div className="hv-chapter-line is-response">
                    <span>{t('atlas.chronicle.response')}</span>
                    <p>{turn.response || t('atlas.chronicle.emptyChapter')}</p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>
      ) : null}

      {!replaying && goal !== undefined && goal !== null && goal.goal !== undefined ? (
        <section className="hv-chronicle-block hv-goal">
          <h3 className="hv-chronicle-title">{t('atlas.chronicle.goal')}</h3>
          <p className="hv-goal-objective">{goal.goal.objective}</p>
          <div className="hv-goal-meta">
            <span>{t(`atlas.chronicle.phase.${phaseKey ?? 'active'}`)}</span>
            {goal.goal.maxGoalRounds !== undefined
              ? <span>{t('atlas.chronicle.rounds', { rounds: goal.roundsStarted ?? 0, max: goal.goal.maxGoalRounds })}</span>
              : null}
          </div>
          {goal.goal.blockedReason?.message !== undefined ? <p className="hv-goal-blocked">{goal.goal.blockedReason.message}</p> : null}
        </section>
      ) : null}

      {!replaying && (goal === null) ? <p className="hv-atlas-hint hv-chronicle-goalempty">{t('atlas.chronicle.noGoal')}</p> : null}

      <section className="hv-chronicle-block">
        <h3 className="hv-chronicle-title">{t('atlas.chronicle.pressure')}</h3>
        {series.length === 0 ? <p className="hv-atlas-hint">{t('atlas.chronicle.noPressure')}</p> : (
          <div className="hv-pressure">
            <div className="hv-pressure-bars" role="img" aria-label={t('atlas.chronicle.pressure')}>
              {series.slice(-18).map(point => {
                const scale = window !== undefined && window > 0 ? window : peak
                const height = scale > 0 ? clamp(point.pressure / scale, 0.02, 1) : 0
                return <i key={point.seq} style={{ height: `${Math.max(6, Math.round(height * 46))}px` }} title={`${formatCompact(point.pressure)} · ${clockOf(point.time)}`} />
              })}
            </div>
            <div className="hv-pressure-meta">
              <span>{focus?.displayName}</span>
              <strong>{formatCompact(peak)}</strong>
            </div>
          </div>
        )}
      </section>

      <section className="hv-chronicle-block">
        <h3 className="hv-chronicle-title">{t('atlas.chronicle.compactionLog')}</h3>
        {compactions.length === 0 ? <p className="hv-atlas-hint">{t('atlas.chronicle.noCompactions')}</p> : (
          <ol className="hv-seals">
            {compactions.slice(0, 6).map(item => (
              <li key={`${item.agent.id}-${item.seq}`}>
                <span className="hv-seal-dot" aria-hidden="true" />
                <span className="hv-seal-kind">{t(item.pruned ? 'atlas.chronicle.prune' : 'atlas.chronicle.seal')}</span>
                <span className="hv-seal-agent">{item.agent.displayName}</span>
                <span className="hv-seal-value">{t('atlas.chronicle.reclaimedValue', { n: formatCompact(item.reclaimed) })}</span>
                <time>{clockOf(item.time)}</time>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  )
}
