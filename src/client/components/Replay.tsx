import { useEffect, useState } from 'react'
import { positionAt, type makeReplay, type PlaybackClock } from '../replay'
import type { SwarmSnapshot } from '../model'
import { getReplaySpeed } from '../preferences'

interface Tape {
  timeline: ReturnType<typeof makeReplay>
}

export function useReplay<T extends Tape>(live: SwarmSnapshot) {
  const [tape, setTape] = useState<T | null>(null)
  const [clock, setClock] = useState<PlaybackClock | null>(null)
  const [position, setPosition] = useState(0)

  function exit() {
    setTape(null)
    setClock(null)
    setPosition(0)
  }

  function enter(tape: T, position = 0, playing = true) {
    setTape(tape)
    setPosition(position)
    setClock({ position, speed: getReplaySpeed(), duration: tape.timeline.duration, stamp: performance.now(), playing })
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
  return { tape, snapshot, position, clock, enter, exit, update }
}
