import { createElement as h, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useReplay } from './Replay'
import { FullGarden, useSwarm, type HiveViewProps } from './HiveView'
import { AmberInspector, GardenControls, type Selection } from './AtlasBoard'
import { AtlasTimeline } from './AtlasTimeline'
import { contextFactsOf, readOutline, type AtlasProjectionValues } from '../atlas'
import { amberReport, buildAmber, fieldAt, homecomingOf, lastAt, pointAt, readAmberAgent, type AgentLog, type AmberTape } from '../amber'
import type { AmberScene } from '../amberScene'
import type { SwarmSnapshot } from '../model'
import { asRecord } from '../utils'

interface AtlasViewProps extends HiveViewProps {
  useProjection?: (key: string) => unknown
}

function useAtlasProjections(read: AtlasViewProps['useProjection'] = () => undefined): AtlasProjectionValues {
  const pressure = read('contextPressure')
  const breakdown = read('contextBreakdown')
  const timeline = read('contextTimeline')
  const outline = read('turnOutline')
  const stats = read('sessionStats')
  const goal = read('goal')
  const chapters = useMemo(() => readOutline(outline), [outline])
  return useMemo(() => ({
    pressure: asRecord(pressure) ?? undefined,
    breakdown: asRecord(breakdown) ?? undefined,
    timeline: asRecord(timeline) ?? undefined,
    stats: asRecord(stats) ?? undefined,
    outline: chapters,
    goal: asRecord(goal),
  }), [pressure, breakdown, timeline, stats, chapters, goal])
}

// Read one pinned history per member, then only pages newer than its cursor.
// Coalesce live traffic without cancelling long reads each time another tool finishes.
function useHistory(client: HiveViewProps['client'], live: SwarmSnapshot) {
  const [logs, setLogs] = useState(new Map<string, AgentLog>())
  const [loading, setLoading] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const latest = useRef(live)
  latest.current = live
  const key = live.agents.map(a => a.id + ':' + a.recent.at(-1)?.seq + ':' + a.running).join('|')
  const refresh = useRef<() => void>(() => {})
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let reading = false, queued = false, timeout = 0
    const cache = new Map<string, AgentLog>()
    async function run() {
      if (reading) { queued = true; return }
      reading = true
      const next = new Map<string, AgentLog>()
      for (const agent of latest.current.agents) {
        const previous = cache.get(agent.id)
        const seq = agent.recent.at(-1)?.seq
        const fresh = previous && !previous.partial && seq !== undefined && seq <= previous.cursor
        const log = fresh ? previous : await readAmberAgent(client, agent, signal, previous)
        if (signal.aborted) return
        next.set(agent.id, log)
        cache.set(agent.id, log)
      }
      setLogs(next)
      setLoading(false)
      reading = false
      if (queued) { queued = false; schedule() }
    }
    function schedule() {
      if (timeout) return
      timeout = window.setTimeout(() => {
        timeout = 0
        void run().catch(error => { if (!signal.aborted) throw error })
      }, cache.size ? 450 : 0)
    }
    setLoading(true)
    refresh.current = schedule
    schedule()
    return () => {
      controller.abort()
      window.clearTimeout(timeout)
      refresh.current = () => {}
    }
  }, [client, attempt])
  useEffect(() => { refresh.current() }, [key])
  return { logs, loading, retry: () => setAttempt(n => n + 1) }
}

export interface AmberGarden {
  scene: AmberScene
  controls: ReactNode
  inspector: ReactNode
  timeline: ReactNode
  selectedId: string | null
  pick: (id: string | null) => void
  start: () => void
  loading: boolean
  report: ReturnType<typeof amberReport>
}

export function SunlitGarden({ client, sessionId = '', useProjection, sidebar = false }: AtlasViewProps & { sidebar?: boolean }) {
  const { snapshot: live, t } = useSwarm(client, sessionId, sidebar ? 1 : 3)
  const projections = useAtlasProjections(useProjection)
  const [selection, select] = useState<Selection>()
  const pick = useCallback((id: string | null) => select(id ? { pane: 'member', id } : undefined), [])
  const player = useReplay<AmberTape>(live)
  const { clock, snapshot } = player
  const history = useHistory(client, live)
  const prepared = useMemo(() => !clock && live.agents.length
    ? buildAmber(live, history.logs, t, { outline: projections.outline }) : null,
    [history.logs, live, t, projections.outline, !!clock])
  // A replay owns the exact trace and chapter index it started with.
  const tape = player.tape ?? prepared
  const at = clock ? player.position : Infinity
  const lead = snapshot.agents.find(a => a.id === sessionId) ?? snapshot.agents[0]
  const agent = snapshot.agents.find(a => a.id === selection?.id) ?? lead
  const trace = agent && tape?.traces.get(agent.id)
  const point = trace && pointAt(trace, at)
  const beat = tape ? lastAt(tape.timeline.beats, at)?.at ?? -1 : -1
  const flowers = useMemo(() => tape ? fieldAt(tape, beat) : [], [tape, beat])
  const home = lead && tape?.traces.get(lead.id)
  const harvest = home && homecomingOf(home, at)
  const quiet = !snapshot.agents.some(a => a.running)
  const letter = !!harvest && quiet && !lead.failed
  useEffect(() => {
    if (!letter && selection?.pane === 'post') select(undefined)
  }, [letter, selection?.pane])
  const report = useMemo(() => tape && amberReport(tape), [tape])

  function go(position: number, playing = false) {
    if (!tape?.timeline.length || (!clock && history.loading)) return
    if (clock) player.update({ position, playing })
    else player.enter(tape, position, playing)
  }
  if (!agent || !trace || !home || !tape || !report) return null
  const facts = clock ? point?.context ?? {} : contextFactsOf(agent, projections, sessionId)
  if (!clock && point) {
    const detail = agent.id === sessionId
    const historical = point.context
    if (!trace.partial && !historical.window && (!detail || !projections.pressure?.contextWindow) &&
      trace.flags.some(p => p.flag === 'model')) {
      delete facts.window
      delete facts.percent
      delete facts.reserve
    }
    facts.window ??= historical.window
    if (!detail || projections.pressure?.projectedTokens === undefined && projections.pressure?.pressureTokens === undefined) {
      facts.used = historical.used ?? facts.used
    }
    if (facts.window && facts.used !== undefined) facts.percent = facts.used / facts.window * 100
    facts.reserve ??= historical.reserve
    if (!facts.breakdown) facts.breakdown = historical.breakdown
    else if (facts.breakdown.injection === undefined && historical.breakdown?.message && historical.breakdown.injection !== undefined) {
      facts.breakdown.injection = Math.round(facts.breakdown.message * historical.breakdown.injection / historical.breakdown.message)
    }
  }

  const seal = home.flags.reduce<typeof point>((last, p) => p.flag === 'seal' && p.at <= at ? p : last, undefined)
  const plots = flowers.slice(0, 6)
  if (flowers.length > 6) {
    // Keep the first five in place. The last plot can show any other file in the list.
    const extra = flowers.slice(5)
    plots[5] = extra.find(f => f.path === selection?.path) ?? extra.reduce((last, f) => f.at > last.at ? f : last)
  }
  function show(next?: Selection) {
    if (next && clock?.playing) player.update({ playing: false })
    select(next)
  }
  const scene: AmberScene = {
    flowers: plots, letter,
    harvest: clock ? harvest?.at : harvest?.event.time,
    seal: clock ? seal?.at : seal?.event.time,
    greeting: !clock && quiet && snapshot.agents.length <= 4 && (letter || !home.points.length && !history.loading)
      ? t(letter ? 'amber.hello' : 'amber.welcome') : undefined,
    open: object => show(typeof object === 'number' ? { pane: 'field', path: plots[object].path }
      : { pane: object === 'hive' ? 'comb' : 'post' }),
  }
  const amber: AmberGarden = {
    selectedId: selection ? agent.id : null, pick, scene, report,
    loading: !clock && (history.loading || !tape.timeline.length),
    start: () => go(0, true),
    controls: <GardenControls t={t} selection={selection} show={show} facts={facts} count={flowers.length} letter={letter} />,
    inspector: selection && <AmberInspector key={selection.pane} selection={selection} show={show} agent={agent}
      snapshot={snapshot} t={t} facts={facts} trace={trace} projections={clock ? {} : projections}
      flowers={flowers} at={at} go={go} partial={tape.partial} />,
    timeline: clock ? <AtlasTimeline trace={trace} tape={tape} player={player} go={go} t={t} />
      : tape.partial && !history.loading && <div className="ha-note" role="status">
        {t('replay.partial')} <button type="button" onClick={history.retry}>{t('amber.retry')}</button>
      </div>,
  }
  return <FullGarden client={client} sessionId={sessionId} t={t} replay={player} amber={amber} sidebar={sidebar} />
}
