import { createElement as h, useEffect, useRef, useState } from 'react'
import { mountGarden, type GardenFrame } from '../garden'
import { gardenAgents } from '../flight'
import type { GardenObject } from '../amberScene'
import type { Translate } from '../model'

const icons = {
  replay: 'M3 4v6h6M3.3 10a9 9 0 1 1 1.6 7M10 8l6 4-6 4Z',
  play: 'M7 4l12 8-12 8Z',
  pause: 'M8 5v14m8-14v14',
  reset: 'M3 5v6h6M3.3 11a9 9 0 1 1 2 7',
  honey: 'M12 2C10 6 5 10 5 14a7 7 0 0 0 14 0c0-4-5-8-7-12ZM9 14q0 3 3 3',
  agents: 'M13 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm-11 12v-1a7 5 0 0 1 14 0v1M17 5a3 3 0 0 1 0 6m1 4q4 1 4 5',
  tools: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM7 9l3 3-3 3m6 0h4',
  writes: 'M15 5l4 4M4 20l5-1L21 7l-4-4L5 15Z',
  tasks: 'M12 2l9 5v10l-9 5-9-5V7ZM8.5 12l2.5 2.5 5-5',
  errors: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 8v5m0 3v.1',
  feed: 'M2 12h5l3-8 4 16 3-8h5',
}
export function GardenIcon({ name }: { name: string }) {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={icons[name as keyof typeof icons]} />
  </svg>
}

export function GardenMark() {
  return <svg width="32" height="32" viewBox="0 0 36 36" aria-hidden="true">
    <g transform="rotate(-22 18 18)">
      <path d="M17 15C3 9 13-2 18 11 24-1 33 11 19 15Z" fill="#d9efff" stroke="#424451" strokeWidth="1.8"/>
      <rect x="4" y="13" width="28" height="18" rx="9" fill="#ffc52c" />
      <path d="M17 13q4 9 0 18M24 13.7q4 8.3 0 16.6" stroke="#312d30" strokeWidth="3.6" fill="none"/>
      <circle cx="10" cy="21" r="1.65" fill="#312d30"/>
      <circle cx="12" cy="24" r="1.6" fill="#f58954"/>
    </g>
  </svg>
}

export function GardenView({ snapshot, clock, compact, selectedId, onPick, t, amber }: GardenFrame & {
  compact: boolean
  selectedId: string | null
  onPick: (id: string | null) => void
  t: Translate
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const labels = useRef<HTMLDivElement>(null)
  const spots = useRef<HTMLDivElement>(null)
  const garden = useRef<ReturnType<typeof mountGarden> | null>(null)
  const drag = useRef({ x: 0, y: 0, moved: false })
  const [fallback, setFallback] = useState(false)
  const agents = gardenAgents(snapshot.agents)
  useEffect(() => {
    if (!canvas.current || !labels.current) return
    try {
      garden.current = mountGarden(canvas.current, labels.current, compact, spots.current)
    } catch (error) {
      console.warn('dsh-hive-link: 3D unavailable, showing the member list', error)
      setFallback(true)
      return
    }
    const element = canvas.current
    const lost = () => setFallback(true)
    element.addEventListener('webglcontextlost', lost)
    return () => {
      element.removeEventListener('webglcontextlost', lost)
      garden.current?.destroy()
      garden.current = null
    }
  }, [compact, fallback, !!amber])
  useEffect(() => { garden.current?.update({ snapshot, clock, amber }) }, [snapshot, clock, compact, amber])
  function open(spot: GardenObject) {
    garden.current?.tap(spot)
    amber?.open(spot)
  }
  if (fallback) return (
    <div className="hv-garden-fallback">
      <small>{t('theme.fallback')}</small>
      {agents.map(agent => <button key={agent.id} type="button" className={agent.running ? 'is-working' : ''}
        onClick={() => onPick(agent.id)}><GardenMark />{agent.displayName}</button>)}
    </div>
  )
  return (
    <div className="hv-garden" onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary) return
      drag.current = { x: event.clientX, y: event.clientY, moved: false }
      event.currentTarget.setPointerCapture(event.pointerId)
    }} onPointerMove={event => {
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
      const state = drag.current
      const dx = event.clientX - state.x
      const dy = event.clientY - state.y
      if (Math.hypot(dx, dy) > 4) state.moved = true
      if (state.moved) {
        garden.current?.rotate(dx, dy)
        state.x = event.clientX
        state.y = event.clientY
      }
    }} onPointerUp={event => {
      if (event.currentTarget.hasPointerCapture(event.pointerId) && !drag.current.moved) onPick(null)
    }}>
      {!compact && <svg className="hv-flight" viewBox="0 0 1000 400" preserveAspectRatio="none" fill="none" aria-hidden="true">
        <path d="M-5 291C100 300 180 201 131 186S104 302 238 234M1005 107C879 75 807 173 869 184S884 67 766 159" stroke="#dcaa4c" strokeDasharray="4 7" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M87 116q2 10 10 11-8 1-10 11-2-10-10-11 8-1 10-11M853 261q2 10 10 11-8 1-10 11-2-10-10-11 8-1 10-11" fill="#ffb919"/>
      </svg>}
      <canvas ref={canvas} aria-hidden="true" />
      {amber && <div ref={spots} className="ha-spots" onPointerDown={e => e.stopPropagation()}>
        <button type="button" title={t('atlas.comb.title')} aria-label={t('atlas.comb.title')} onClick={() => open('hive')}/>
        <button type="button" hidden={!amber.letter} title={t('amber.post')} aria-label={t('amber.post')} onClick={() => open('post')}/>
        {amber.flowers.map((f, i) => <button key={f.path} type="button" title={f.path}
          aria-label={f.path} onClick={() => open(i)} />)}
      </div>}
      <div className={`hv-bees${agents.length > 5 ? ' is-dense' : ''}`} ref={labels}>
        {agents.map(agent => (
          <button key={agent.id} type="button" className={`hv-bee${agent.running ? ' is-working' : ''}`}
            aria-label={t('hud.inspector.openAgent', { name: agent.displayName })}
            aria-pressed={agent.id === selectedId}
            onPointerDown={event => {
              event.stopPropagation()
              event.currentTarget.setPointerCapture(event.pointerId)
            }}
            onClick={() => { if (amber) garden.current?.greet(agent.id); onPick(agent.id) }}>
            <span><b>{agent.displayName}</b></span>
            {agent.isLead && amber?.greeting && !compact && !selectedId &&
              <small className="ha-greeting">{amber.greeting}</small>}
          </button>
        ))}
      </div>
      <div className="hv-orbit" onPointerDown={event => event.stopPropagation()}>
        <span>{t('amber.hint')}</span>
        <button type="button" className="hv-icon-btn" title={t('theme.reset')} aria-label={t('theme.reset')} onClick={() => garden.current?.reset()}>
          <GardenIcon name="reset" />
        </button>
      </div>
    </div>
  )
}
