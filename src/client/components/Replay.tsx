import { createElement as h, useEffect, useRef, useState } from 'react'
import { makeReplay, readFlights, positionAt, type PlaybackClock } from '../replay'
import type { ClientHost } from '../store'
import type { SwarmSnapshot, Translate } from '../model'
import { GardenIcon } from './GardenView'
import { getReplaySpeed } from '../preferences'

interface Tape {
  timeline: ReturnType<typeof makeReplay>
  partial: boolean
}

export function useReplay(client: ClientHost, live: SwarmSnapshot, t: Translate) {
  const [tape, setTape] = useState<Tape | null>(null)
  const [message, setMessage] = useState('')
  const [clock, setClock] = useState<PlaybackClock | null>(null)
  const [position, setPosition] = useState(0)
  const request = useRef<AbortController | null>(null)

  function exit() {
    request.current?.abort()
    request.current = null
    setMessage('')
    setTape(null)
    setClock(null)
    setPosition(0)
  }
  useEffect(() => () => request.current?.abort(), [])
  async function start() {
    exit()
    const controller = new AbortController()
    request.current = controller
    const { signal } = controller
    const progress = (n: number) => setMessage(t('replay.loading', { n, total: live.agents.length }))
    progress(0)
    try {
      const { records, partial } = await readFlights(client, live.agents, signal, progress)
      if (signal.aborted) return
      if (!records.length) {
        setMessage(t(partial ? 'replay.unavailable' : 'replay.empty'))
        return
      }
      const timeline = makeReplay(live, records, t)
      setMessage('')
      setTape({ timeline, partial })
      setClock({ position: 0, speed: getReplaySpeed(), duration: timeline.duration, stamp: performance.now(), playing: true })
    } catch {
      if (!signal.aborted) setMessage(t('replay.unavailable'))
    }
  }

  function update(change: Partial<PlaybackClock>) {
    if (!clock) return
    const stamp = performance.now()
    const value = change.position ?? positionAt(clock, stamp)
    setPosition(value)
    setClock({ ...clock, ...change, position: value, stamp, playing: value < clock.duration && (change.playing ?? clock.playing) })
  }
  useEffect(() => {
    if (!clock?.playing) return
    const tick = window.setInterval(() => {
      const value = positionAt(clock, performance.now())
      if (value >= clock.duration) update({ playing: false })
      else setPosition(value)
    }, 80)
    const hide = () => { if (document.hidden) update({ playing: false }) }
    document.addEventListener('visibilitychange', hide)
    return () => {
      window.clearInterval(tick)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [clock])

  const snapshot = tape ? tape.timeline.frame(position) : live
  return { tape, snapshot, position, clock, message, start, exit, update }
}

function timestamp(ms: number) {
  const s = Math.floor(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function ReplayBar({ replay, t }: { replay: ReturnType<typeof useReplay>; t: Translate }) {
  const { tape, clock, message, position, update, snapshot } = replay
  if (message) return <div className="hv-replay-message" role="status">
    <span>{message}</span><button type="button" onClick={replay.exit}>{t('replay.back')}</button>
  </div>
  if (!clock || !tape) return null
  const ended = position >= clock.duration
  const action = ended ? 'again' : clock.playing ? 'pause' : 'play'
  const { bars } = tape.timeline
  const peak = Math.max(...bars)
  const original = new Date(snapshot.lastAt ?? 0).toLocaleTimeString([], { hour12: false })
  return (
    <section className="hv-replay" aria-label={t('replay.title')}>
      <div className="hv-replay-head">
        <strong><GardenIcon name="replay" />{t(ended ? 'replay.end' : 'replay.title')}</strong>
        <time>{original}</time>
        <span>{t(tape.partial ? 'replay.partial' : 'replay.cut', { count: tape.timeline.length })}</span>
        <button type="button" onClick={replay.exit}>{t('replay.back')}</button>
      </div>
      <div className="hv-replay-controls">
        <button type="button" className="hv-play" aria-label={t('replay.' + action)} title={t('replay.' + action)}
          onClick={() => update(ended ? { position: 0, playing: true } : { playing: !clock.playing })}>
          <GardenIcon name={ended ? 'replay' : action} />
        </button>
        <div className="hv-wave">
          <div aria-hidden="true">{bars.map((n, i) => <i key={i} style={{ height: 3 + Math.sqrt(n / peak) * 21 }}
            className={i * clock.duration <= position * bars.length ? 'is-past' : ''} />)}</div>
          <input type="range" min="0" max={clock.duration} step="1" value={Math.round(position)}
            aria-label={t('replay.seek')} aria-valuetext={timestamp(position)}
            onChange={event => update({ position: Number(event.target.value) })} />
        </div>
        <time>{timestamp(position)} / {timestamp(clock.duration)}</time>
        <select value={clock.speed} aria-label={t('replay.speed')} onChange={event => update({ speed: Number(event.target.value) })}>
          {[0.5, 1, 2, 4, 8, 16].map(speed => <option key={speed} value={speed}>{speed}×</option>)}
        </select>
      </div>
    </section>
  )
}
