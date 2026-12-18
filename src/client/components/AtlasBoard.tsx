import { createElement as h, useId, useState } from 'react'
import { WorkerInspector, clockOf } from './HiveView'
import { GardenMark } from './GardenView'
import { IconClose } from '../icons'
import { cellsOf, liveAction, pointAt, segmentsOf, type AmberPoint, type Cell, type Flower, type Trace } from '../amber'
import {
  archetypeKeyOf, cacheHitPercentOfAgent, familyMessagesOf, flattenLineage, lineageOf,
  type AtlasProjectionValues, type ContextFacts,
} from '../atlas'
import { jarStateOf, type HiveAgentView, type SwarmSnapshot, type Translate } from '../model'
import { formatCompact, formatDuration, formatInt } from '../utils'

export interface Selection {
  pane: 'member' | 'comb' | 'field' | 'post' | 'journal'
  path?: string
  id?: string
}

interface Props {
  selection: Selection
  show: (next?: Selection) => void
  t: Translate
  facts: ContextFacts
  agent: HiveAgentView
  snapshot: SwarmSnapshot
  trace: Trace
  flowers: Flower[]
  projections: AtlasProjectionValues
  at: number
  go: (at: number) => void
  partial: boolean
}

function Keepsake({ kind }: { kind: Selection['pane'] }) {
  if (kind === 'journal' || kind === 'member') return <GardenMark />
  return <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true" strokeLinejoin="round">
    {kind === 'comb' ? <g stroke="#cf7910" strokeWidth="1.2">
      <path fill="#ffdf75" d="M7 3 11.5 5.5V11L7 13.5 2.5 11V5.5Z"/>
      <path fill="#ffbe29" d="M17 3 21.5 5.5V11L17 13.5 12.5 11V5.5Z"/>
      <path fill="#ffac1b" d="M12 11.5 16.5 14V19.5L12 22 7.5 19.5V14Z"/>
      <path stroke="#fff5c2" fill="none" d="m4.5 7 2.6-1.5M15 7l2-1.3m-7.3 10 2-1.3"/>
    </g> : kind === 'field' ? <g>
      {[0,60,120,180,240,300].map(a => <ellipse key={a} cx="12" cy="6" rx="3.5" ry="4.8" transform={`rotate(${a} 12 12)`} fill="#ffbaa8" stroke="#f08c72"/>)}
      <circle cx="12" cy="12" r="4.5" fill="#ffc633" stroke="#fff9ec" strokeWidth="1.4"/>
    </g> : <g transform="rotate(-9 12 12)">
      <rect x="2" y="5" width="20" height="15" rx="3" fill="#ffedc5" stroke="#cd8843" strokeWidth="1.4"/>
      <path d="m3 6 9 7 9-7" stroke="#db9c4e" strokeWidth="1.5" fill="none"/>
      <path d="M12 17c-9-6-2-10 0-6 2-4 9 0 0 6Z" fill="#f65c61"/>
    </g>}
  </svg>
}

function percent(n?: number) { return n === undefined ? '—' : Math.round(n) + '%' }

export function GardenControls({ t, selection, show, facts, count, letter }: {
  t: Translate; selection?: Selection; show: Props['show']; facts: ContextFacts; count: number; letter: boolean
}) {
  const items: [Selection['pane'], string, string?][] = [
    ['comb', t('amber.comb'), percent(facts.percent)], ['field', t('atlas.tab.field'), String(count)],
    letter ? ['post', t('amber.post')] : ['journal', t('amber.journal')],
  ]
  return <div className="ha-pocket" role="group" aria-label={t('atlas.tabs')}>
    {items.map(([pane, name, value]) => <button type="button" key={pane} aria-label={[name, value].join(' ').trim()}
      aria-expanded={selection?.pane === pane} title={name}
      onClick={() => show(selection?.pane === pane ? undefined : { pane, id: pane === 'comb' ? selection?.id : undefined })}>
      <Keepsake kind={pane}/><span>{name}</span>{value && <b>{value}</b>}
    </button>)}
  </div>
}

function Comb({ facts, t, trace, at, go }: Props) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '')
  const parts = segmentsOf(facts)
  const [focus, setFocus] = useState<Cell>()
  const cap = trace.flags.reduce<AmberPoint | undefined>((last, p) => p.at <= at && p.event.kind === 'compaction' ? p : last, undefined)
  return <>
    <div className="ha-comb" title={t('amber.cell')}>
      <svg viewBox="0 0 105 89" width="108" aria-hidden="true">
        <defs>
          <pattern id={'hatch' + uid} width="3.2" height="3.2" patternUnits="userSpaceOnUse" patternTransform="rotate(38)">
            <rect fill="#f9f6ef" width="3.2" height="3.2"/><path stroke="#c6b597" d="M0 0V3.2" strokeWidth="2" />
          </pattern>
        </defs>
        {cellsOf(parts).map((kind, i) => <path key={i} className={'ha-cell is-' + kind}
          style={{ opacity: !focus || focus === kind ? 1 : 0.22, fill: kind === 'reserve' ? 'url(#hatch' + uid + ')' : undefined }}
          transform={`translate(${(i % 10) * 10 + (Math.floor(i / 10) % 2 ? 10 : 5)} ${83 - Math.floor(i / 10) * 8.55})`}
          d="M0-5.1 4.42-2.55V2.55L0 5.1-4.42 2.55V-2.55Z"/>)}
      </svg>
      <div><strong>{percent(facts.percent)}</strong>
        <div>{facts.used === undefined ? '—' : formatCompact(facts.used)} / {facts.window ? formatCompact(facts.window) : '—'}</div>
        <small>{t('amber.estimate')}</small>
      </div>
    </div>
    <dl className="ha-key" aria-label={t('atlas.comb.legend')} onPointerLeave={() => setFocus(undefined)}>
      {parts.map(({ kind, tokens }) => <div key={kind} title={kind === 'reserve' ? t('amber.reserveHint') : formatInt(tokens)}
        onPointerEnter={() => setFocus(kind)}>
        <dt><i className={'ha-cell is-' + kind} />{t(kind === 'free' && facts.reserve !== undefined ? 'amber.headroom' : 'atlas.comb.' + kind)}</dt><dd>{formatCompact(tokens)}</dd>
      </div>)}
    </dl>
    {!parts.length && <p>{t('atlas.comb.noWindow')}</p>}
    {!!parts.length && !facts.breakdown && <p>{t('atlas.comb.noBreakdown')}</p>}
    {cap && <button type="button" className="ha-row ha-cap" onClick={() => go(cap.at)}>
      <b>{t('amber.flag.' + cap.flag)}</b>
      <span>{cap.event.reclaimed === undefined ? t('amber.unknownNet') : t('amber.net', { count: formatCompact(cap.event.reclaimed) })}</span>
      <time>{clockOf(cap.event.time)}</time>
    </button>}
  </>
}

function Field({ t, trace, at, flowers, selection, show, go }: Props) {
  const active = at === Infinity ? liveAction(trace) : pointAt(trace, at)
  const path = selection.path ?? active?.paths?.[0]
  const file = flowers.find(f => f.path === path) ?? flowers.at(-1)
  if (!file) return <p>{t('atlas.field.empty')}</p>
  return <>
    <div className="ha-file">
      <b>{file.path}</b>
      <p>{t('amber.visits', { reads: file.reads, writes: file.writes })}
        {file.pending > 0 && ' · ' + t('amber.pending')}
        {file.failed > 0 && ' · ' + t('amber.failed', { count: file.failed })}</p>
      <div className="ha-links">
        <button type="button" onClick={() => go(file.first)}>{t('amber.first')} {clockOf(file.firstAt)}</button>
        <button type="button" onClick={() => go(file.at)}>{t('amber.last')} {clockOf(file.lastAt)}</button>
      </div>
    </div>
    {flowers.map(f => <button className="ha-row" key={f.path} title={f.path} type="button" aria-pressed={file === f}
      onClick={e => { show({ pane: 'field', path: f.path }); e.currentTarget.closest('aside')?.scrollTo({ top: 0 }) }}>
      <Keepsake kind="field"/><span>{f.name}</span>
      <small>{f.reads + f.writes || (f.pending ? t('amber.pending') : t('amber.failure'))}</small>
    </button>)}
  </>
}

function Letter({ t, snapshot, flowers, partial }: Props) {
  const count = flowers.filter(f => f.reads || f.writes).length
  const { jars } = jarStateOf(snapshot.totals.outTokens)
  const date = snapshot.lastAt && new Date(snapshot.lastAt)
  return <div className="ha-letter">
    <div className="ha-stamp"><GardenMark /></div>
    <time>{date ? [date.getFullYear(), date.getMonth() + 1, date.getDate()].join(' · ') : ''}</time>
    <h3>{t('amber.dear')}</h3>
    <p>{t(partial || !count ? 'amber.sun' : count === 1 ? 'amber.one' : 'amber.bouquet', { count })}</p>
    <p>{t(jars > 0 ? 'amber.honey' : 'amber.rest')}</p>
    <div className="ha-sign">{t('amber.signature')} <span>♥</span></div>
    {!partial && (jars > 0 || count > 0) && <small>
      {count > 0 && t('amber.flowers', { count })}{count > 0 && jars > 0 && ' · '}{jars > 0 && t('amber.carried', { count: jars })}
    </small>}
  </div>
}

function Journal({ t, snapshot, trace, projections, show, go, at }: Props) {
  const stats = projections.stats
  const goal = projections.goal?.goal
  const flags = trace.flags.filter(p => p.at <= at)
  const agents = snapshot.agents
  const messages = familyMessagesOf(agents)
  return <>
    {goal && <p>{goal.objective} · {goal.phase && t('atlas.chronicle.phase.' + goal.phase)}
      {goal.maxGoalRounds !== undefined && t('atlas.chronicle.rounds', { rounds: projections.goal?.roundsStarted ?? 0, max: goal.maxGoalRounds })} {goal.blockedReason?.message}</p>}
    <p>{t('atlas.chronicle.turns')} {snapshot.totals.turns} · {t('atlas.chronicle.steps')} {snapshot.totals.steps}
      {' · '}{t('atlas.comb.compactions')} {snapshot.totals.compactions}</p>
    {stats && <dl className="ha-key">
      <div><dt>{t('atlas.chronicle.ttft')}</dt><dd>{stats.ttftSteps && stats.ttftMs ? Math.round(stats.ttftMs / stats.ttftSteps) + ' ms' : '—'}</dd></div>
      <div><dt>{t('atlas.chronicle.speed')}</dt><dd>{stats.decodeMs && stats.decodeTokens ? Math.round(1000 * stats.decodeTokens / stats.decodeMs) + ' tok/s' : '—'}</dd></div>
      <div><dt>{t('atlas.chronicle.llm')}</dt><dd>{stats.llmMs === undefined ? '—' : formatDuration(stats.llmMs)}</dd></div>
      <div><dt>{t('atlas.chronicle.tool')}</dt><dd>{stats.toolMs === undefined ? '—' : formatDuration(stats.toolMs)}</dd></div>
    </dl>}
    <h4>{t('amber.tab.waggle')}</h4>
    {flattenLineage(lineageOf(agents, agents[0].id)).map(({ agent, depth }) =>
      <button className="ha-row" type="button" key={agent.id} style={{ paddingLeft: Math.min(depth, 5) * 12 + 6 }}
        onClick={() => show({ pane: 'member', id: agent.id })}>
        {depth > 0 && '↳ '}<span>{agent.displayName}</span>{t('atlas.archetype.' + archetypeKeyOf(agent))}
      </button>)}
    {messages.map(m => <p key={m.fromId + '/' + m.seq}>
      <strong>{m.from} → {m.to ?? t('atlas.waggle.unknown')}</strong> {m.text}
    </p>)}
    <h4>{t('amber.tab.events')} · {flags.length}</h4>
    {!flags.length && <p>{t('amber.noEvents')}</p>}
    {flags.reverse().map(p => <button type="button" key={p.event.seq} className="ha-row" onClick={() => go(p.at)}>
      <time>{clockOf(p.event.time)}</time><b>{t('amber.flag.' + p.flag)}</b>
      <span>{p.paths?.join(' · ') ?? p.event.subject ?? p.event.model ?? p.event.tool}</span>
      {p.delta !== undefined && p.delta !== 0 && <small>{p.delta > 0 ? '+' : '−'}{formatCompact(Math.abs(p.delta))}</small>}
    </button>)}
    <small>{t('atlas.note')}</small>
  </>
}

export function AmberInspector(props: Props) {
  const { selection: { pane }, t, agent, show, snapshot, flowers, at, partial } = props
  const cache = percent(cacheHitPercentOfAgent(agent))
  const links = <div className="ha-links">
    {pane !== 'comb' && <button type="button" onClick={() => show({ pane: 'comb', id: agent.id })}>{t('amber.seeComb')}</button>}
    <button type="button" onClick={() => show({ pane: 'journal', id: agent.id })}>{t('amber.journal')} ›</button>
  </div>
  if (pane === 'member') return <WorkerInspector agent={agent} t={t} now={at === Infinity ? Date.now() : snapshot.lastAt ?? 0} onClose={() => show()}>
    <div className="ha-profile">
      <b>{t('atlas.archetype.' + archetypeKeyOf(agent))}</b>
      <div>{t('atlas.inspector.tokensIn')} {formatCompact(agent.tokensIn)} · {t('atlas.inspector.reasoning')} {formatCompact(agent.reasoningTokens)}
        {' · '}{t('atlas.comb.cache')} {cache}</div>
      {links}
    </div>
  </WorkerInspector>
  const title = pane === 'comb' ? t('amber.heading', { name: agent.displayName })
    : pane === 'field' ? t('amber.allFiles', { count: flowers.length }) : t('amber.' + pane)
  return <aside className={'hv-inspector ha-panel is-' + pane} aria-label={title}>
    <div className="hv-inspector-head">
      <h3><Keepsake kind={pane} />{title}</h3>
      <button type="button" className="hv-icon-btn" onClick={() => show()} aria-label={t('report.close')}><IconClose size={15}/></button>
    </div>
    {partial && pane !== 'post' && <small>{t('replay.partial')}</small>}
    {pane === 'comb' && <>
      <Comb {...props} />
      <div className="ha-between"><span>{t('atlas.comb.cache')} {cache}</span>{links}</div>
    </>}
    {pane === 'field' && <Field {...props}/>}
    {pane === 'post' && <><Letter {...props}/>{links}</>}
    {pane === 'journal' && <Journal {...props}/>}
  </aside>
}
