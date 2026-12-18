import { createElement as h, useEffect, useId, useMemo, useRef, useState } from 'react'
import { pointAt, type AmberPoint, type AmberTape, type Trace } from '../amber'
import { clockOf } from './HiveView'
import type { Translate } from '../model'
import { REPLAY_SPEEDS } from '../preferences'
import { clamp, formatCompact, truncate } from '../utils'
import { GardenIcon } from './GardenView'
import type { useReplay } from './Replay'

type Player = Pick<ReturnType<typeof useReplay>, 'clock' | 'position' | 'update' | 'exit'>

function chart(trace: Trace, duration: number) {
  const x = (at: number) => +(at / duration * 1000).toFixed(2)
  const peak = trace.points.reduce((n, p) => Math.max(n, p.context.used ?? 0), 1)
  let path = '', last = -1, start = 0
  const steps: number[] = []
  for (const point of trace.points) {
    const { used, window } = point.context
    if (point.event.kind === 'step' || point.event.kind === 'tool-end' || point.flag) steps.push(point.at)
    if (used === undefined) continue
    const y = +(94 - 76 * clamp(used / (window || peak), 0, 1)).toFixed(2)
    if (y === last) continue
    if (!path) {
      start = x(point.at)
      path = `M${start} ${y}`
    } else path += `H${x(point.at)}V${y}`
    last = y
  }
  if (path) path += 'H1000'
  if (!steps.length) for (const p of trace.points) steps.push(p.at)
  return { path, start, steps, peak }
}

function labelsFor(flags: AmberPoint[], duration: number, count: number) {
  const priority = { seal: 5, prune: 4, model: 4, skill: 3, error: 3, task: 3, write: 2, inject: 1 }
  const slots: AmberPoint[] = []
  for (const p of flags) {
    const last = slots.at(-1)
    if (!last || p.at - last.at > duration / count) slots.push(p)
    else if (priority[p.flag!] > priority[last.flag!]) slots[slots.length - 1] = p
  }
  return slots
}

interface Props {
  trace: Trace
  player: Player
  tape: AmberTape
  go: (at: number, play?: boolean) => void
  t: Translate
}

export function AtlasTimeline({ trace, tape, player, go, t }: Props) {
  const id = 'ha-' + useId().replace(/[^a-zA-Z0-9]/g, '')
  const rail = useRef<HTMLDivElement>(null)
  const chapters = useRef<HTMLDivElement>(null)
  const [peek, setPeek] = useState<number>()
  const [labelCount, setLabelCount] = useState(8)
  const { duration, length } = tape.timeline
  const { clock } = player
  const at = player.position
  const { path, start, steps, peak } = useMemo(() => chart(trace, duration), [trace, duration])
  const seals = useMemo(() => trace.flags.filter(p => p.flag === 'seal' || p.flag === 'prune'), [trace])
  const seal = seals.reduce((last, p) => (p.prior?.at ?? p.at) <= at ? p : last, seals[0])
  const before = seal?.prior?.at ?? Math.max(0, (seal?.at ?? 0) - 1)
  const turn = trace.chapters.reduce((last, c, i) => c.at <= at ? i : last, -1)
  useEffect(() => {
    const row = chapters.current, button = row?.children[turn] as HTMLElement | undefined
    if (!row || !button) return
    const left = button.offsetLeft
    if (left < row.scrollLeft) row.scrollLeft = left
    else if (left + button.offsetWidth > row.scrollLeft + row.clientWidth) row.scrollLeft = left + button.offsetWidth - row.clientWidth
  }, [turn, trace.chapters.length])
  useEffect(() => {
    if (!rail.current) return
    const observer = new ResizeObserver(([e]) => setLabelCount(Math.max(2, Math.floor(e.contentRect.width / 80))))
    observer.observe(rail.current)
    return () => observer.disconnect()
  }, [!!length])
  const flags = useMemo(() => labelsFor(trace.flags, duration, labelCount), [trace, duration, labelCount])
  const point = pointAt(trace, at)
  const prev = steps.reduce((last, n) => n < at - 1 ? n : last, 0)
  const next = steps.find(n => n > at + 1) ?? duration
  const x = 100 * at / duration
  const hover = peek === undefined ? undefined : pointAt(trace, peek * duration)
  const verb = clock?.playing ? 'pause' : at >= duration ? 'again' : 'play'
  const flagButtons = flags.map(p => (
    <button type="button" key={p.event.seq} onClick={() => go(p.at)}
      style={{ left: `clamp(34px, ${p.at / duration * 100}%, 100% - 34px)` }}
      aria-pressed={point === p} title={`${clockOf(p.event.time)} · ${t('amber.flag.' + p.flag)}`}>
      {t('amber.flag.' + p.flag)}
    </button>
  ))
  return (
    <section className="hv-replay ha-history" aria-label={t('atlas.chronicle.pressure')}>
      <div className="ha-controls">
        <button type="button" onClick={() => go(prev)} disabled={!length || at <= 0} title={t('amber.prev')} aria-label={t('amber.prev')}>‹</button>
        <button type="button" className="ha-play" title={t('replay.' + verb)} aria-label={t('replay.' + verb)}
          disabled={!length} onClick={() => clock?.playing ? player.update({ playing: false }) : go(verb === 'again' ? 0 : at, true)}>
          <GardenIcon name={clock?.playing ? 'pause' : 'play'} />
        </button>
        <button type="button" onClick={() => go(next)} disabled={at >= duration} aria-label={t('amber.next')} title={t('amber.next')}>›</button>
        <strong>{t('amber.replay')}{turn >= 0 ? ' · ' + t('atlas.chronicle.turnNo', { n: trace.chapters[turn].turn }) : ''}</strong>
        <time>{point && clockOf(point.event.time)}</time>
        {clock && <select value={clock.speed} onChange={e => player.update({ speed: +e.target.value })} aria-label={t('replay.speed')}>
          {REPLAY_SPEEDS.map(n => <option key={n} value={n}>{n}×</option>)}
        </select>}
        {seal && <div className="ha-compare">
          <button type="button" aria-pressed={at === before} onClick={() => go(before)}>{t(seal.event.pruned ? 'amber.prePrune' : 'amber.before')}</button>
          <button type="button" aria-pressed={at === seal.at} onClick={() => go(seal.at)}>{t(seal.event.pruned ? 'amber.postPrune' : 'amber.after')}</button>
        </div>}
        <button type="button" className="ha-back" onClick={player.exit}>{t('replay.back')}</button>
      </div>
      {tape.partial && <div className="ha-note" role="status">{t('replay.partial')}</div>}
      {!!length && <div className="ha-rail" ref={rail}>
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id={id} x1="0" x2="0" y2="1"><stop stopColor="#f8b840" stopOpacity=".37"/><stop offset="1" stopColor="#f8b840" stopOpacity=".03"/></linearGradient>
            <clipPath id={id + 'past'}><rect width={x * 10} height="100" /></clipPath>
          </defs>
          {[42,68,94].map(y => <path key={y} d={`M0 ${y}H1000`} stroke="#a08047" opacity=".18" strokeDasharray="3 5"/>)}
          {flags.map(p => <path key={p.event.seq} d={`M${p.at / duration * 1000} 27V94`} stroke="#bc8c3e" opacity=".38" strokeDasharray="3 4"/>)}
          {path && <g>
            <path d={path + 'V94H' + start + 'Z'} fill={`url(#${id})`} clipPath={`url(#${id}past)`}/>
            <path d={path} fill="none" stroke="#a1b1a6" opacity=".65" strokeDasharray="5 4" strokeWidth="2"/>
            <path d={path} fill="none" stroke="#e29312" strokeLinejoin="round" strokeWidth="2.8" clipPath={`url(#${id}past)`}/>
          </g>}
          <path d={`M${x * 10} 25V98`} stroke="#ad7211" strokeWidth="1.7" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="ha-flags">{flagButtons}</div>
        {flags.map(p => p.context.used !== undefined && <i key={p.event.seq} className="ha-dot" aria-hidden="true"
          style={{ left: (p.at / duration * 100) + '%', top: (94 - 76 * clamp(p.context.used / (p.context.window || peak), 0, 1)) + '%' }} />)}
        {point?.context.used !== undefined && <i className="ha-cursor" style={{ left: x + '%',
          top: (94 - 76 * clamp(point.context.used / (point.context.window || peak), 0, 1)) + '%' }} />}
        {!path && <span className="ha-no-data">{t('atlas.chronicle.noPressure')}</span>}
        {hover && peek !== undefined && <output style={{ left: `clamp(72px, ${peek * 100}%, 100% - 72px)` }}>
          {clockOf(hover.event.time)} · {hover.context.used === undefined ? '—' : formatCompact(hover.context.used)}
        </output>}
        <input type="range" min={0} max={duration} value={Math.round(at)} step={1} aria-label={t('replay.seek')}
          aria-valuetext={point && [clockOf(point.event.time), point.context.used !== undefined && formatCompact(point.context.used)].filter(Boolean).join(' · ')}
          onPointerMove={e => {
            const box = rail.current!.getBoundingClientRect()
            setPeek(clamp((e.clientX - box.left) / box.width, 0, 1))
          }}
          onPointerLeave={() => setPeek(undefined)}
          onChange={e => go(+e.target.value)}
          onKeyDown={e => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
            e.preventDefault()
            go(e.key === 'ArrowLeft' ? prev : next)
          }} />
      </div>}
      {point?.event.kind === 'compaction' && <div className="ha-note">
        {t('amber.flag.' + point.flag)} · {point.event.reclaimed === undefined ? t('amber.unknownNet') : t('amber.net', { count: formatCompact(point.event.reclaimed) })}
        {point.prior?.context.percent !== undefined && point.context.percent !== undefined &&
          ' · ' + Math.round(point.prior.context.percent) + '% → ' + Math.round(point.context.percent) + '%'}
      </div>}
      {trace.chapters.length > 0 && <div ref={chapters} className="ha-chapters" aria-label={t('atlas.chronicle.chapters')}>
        {trace.chapters.map((chapter, i) => <button key={chapter.seq} type="button" aria-pressed={turn === i}
          onClick={() => go(chapter.at)} title={[chapter.prompt, chapter.end !== undefined && at >= chapter.end && chapter.response].filter(Boolean).join('\n')}
          style={{ flexGrow: ((trace.chapters[i+1]?.at ?? duration) - chapter.at) / duration }}>
          <b>{String(chapter.turn).padStart(2, '0')}</b>
          <span>{truncate(chapter.prompt || t('atlas.chronicle.turnNo', { n: chapter.turn }), 45)}</span>
        </button>)}
      </div>}
    </section>
  )
}
