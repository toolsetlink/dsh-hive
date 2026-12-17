import { describe, expect, it, vi } from 'vitest'
import { buildFamily, type SwarmSnapshot } from '../src/client/model'
import { makeReplay, positionAt, readFlights, type FlightRecord } from '../src/client/replay'
import { applyHiveEvent, initialHiveState } from '../src/shared/fold'
import type { HiveEvent } from '../src/shared/hive'

const t = (key: string) => key
const signal = new AbortController().signal
const live: SwarmSnapshot = {
  ...buildFamily({ byId: {
    lead: { id: 'lead', projectionValues: { hive: { counts: { outTokens: 91000 } } } },
    bee: { id: 'bee', origin: 'subagent', parentId: 'lead', projectionValues: { hive: { cut: 2 } } },
  } }, 'lead', t),
  phase: 'idle', combo: 0, comboAt: 0, bestCombo: 17, peakAgents: 2, observed: true, broadcasts: [], eventTimes: [],
}

function row(seq: number, type: string, data = {}) {
  return { event: { seq, time: seq * 1000 + 1, type, data } }
}
function page(cursor: number, records: ReturnType<typeof row>[], hasMore = false) {
  return { ok: true, value: { cursor, records, hasMore } }
}
function record(seq: number, kind: HiveEvent['kind'], fields: Partial<HiveEvent> = {}): FlightRecord {
  return { id: 'lead', event: { kind, seq, time: 1000 + seq * 200, ...fields } }
}

describe('reading DSH history', () => {
  it('pins the cursor, omits undefined fields, skips inherited events and pairs calls across pages', async () => {
    const events = vi.fn()
      .mockResolvedValueOnce(page(3, [row(2, 'tool/result', { callId: 'a', message: { isError: true, content: 'private value' } }), row(3, 'turn/end')], true))
      .mockResolvedValueOnce(page(3, [row(0, 'turn/start'), row(1, 'tool/call', { callId: 'a', name: 'write_file', arguments: '{"path":"/tmp/notes.md"}' })]))
      .mockResolvedValueOnce(page(2, [row(0, 'user/message'), row(1, 'tool/call'), row(2, 'assistant/message', { text: 'private value', usage: { outputTokens: 40, cacheReadTokens: 18 } })]))
    const progress = vi.fn()
    const { records, partial } = await readFlights({ get: () => ({ session: { events } }) }, live.agents, signal, progress)
    expect(partial).toBe(false)
    expect(events.mock.calls[0][0]).toStrictEqual({ address: { kind: 'session', sessionId: 'lead' }, maxMessages: 32 })
    expect(events.mock.calls[1][0]).toMatchObject({ throughSeq: 3, beforeSeq: 2 })
    expect(events.mock.calls[2][0].address).toEqual({ kind: 'subagent', childSessionId: 'bee', parentSessionId: 'lead', mode: 'unknown' })
    expect(progress.mock.calls).toEqual([[1], [2]])
    expect(records).toHaveLength(5)
    expect(JSON.stringify(records)).not.toContain('private value')
    const tape = makeReplay(live, records, t)
    expect(tape.frame(0).agents).toHaveLength(1)
    expect(tape.frame(1000).agents[0].open[0]).toMatchObject({ tool: 'write_file', target: 'notes.md' })
    const last = tape.frame(tape.duration)
    expect(last.totals).toMatchObject({ toolCalls: 1, writeOps: 1, toolErrors: 1, outTokens: 40, cacheReadTokens: 18 })
    expect(last.agents[0].recent[2]).toMatchObject({ tool: 'write_file', target: 'notes.md', ms: 1000, ok: false })
    expect(last.agents[0].open).toEqual([])
    expect(live.totals.outTokens).toBe(91000)
  })

  it('discards a changed page cut and marks the recent-only fallback without doubling the counts', async () => {
    const events = vi.fn().mockResolvedValueOnce(page(9, [row(9, 'user/message')], true))
      .mockResolvedValueOnce(page(10, [row(0, 'turn/start')]))
    const recent = [record(9, 'user').event]
    const result = await readFlights({ get: () => ({ session: { events } }) }, [{ ...live.agents[0], recent }], signal, vi.fn())
    expect(result).toEqual({ partial: true, records: [{ id: 'lead', event: recent[0] }] })
  })

  it('aborts in-flight reads instead of playing a fragment after leaving the conversation', async () => {
    const controller = new AbortController()
    const events = vi.fn(async () => { controller.abort(); return page(1, []) })
    const progress = vi.fn()
    await expect(readFlights({ get: () => ({ session: { events } }) }, live.agents, controller.signal, progress)).rejects.toMatchObject({ name: 'AbortError' })
    expect(events).toHaveBeenCalledOnce()
    expect(progress).not.toHaveBeenCalled()
  })

  it('rebuilds the selected task tree, including revisions, removal, and a switch back to another tree', async () => {
    const tree = (id: string, status: string) => ({ tree: { id, tasks: [
      { id: 'p', title: 'Root', status: 'active' }, { id: 's', parent: 'p', title: id, status, details: 'omitted' },
      { id: 'r', title: 'Retired', status: 'retired' },
    ] } })
    const events = async () => page(4, [
      row(0, 'plugin:timeline/tree', tree('one', 'active')),
      row(1, 'plugin:timeline/tree', tree('one', 'done')),
      row(2, 'plugin:timeline/tree', tree('two', 'blocked')),
      row(3, 'plugin:timeline/select', { treeId: 'one' }),
      row(4, 'plugin:timeline/remove', { treeId: 'one' }),
    ])
    const result = await readFlights({ get: () => ({ session: { events } }) }, live.agents.slice(0, 1), signal, vi.fn())
    expect(JSON.stringify(result)).not.toContain('omitted')
    const tape = makeReplay(live, result.records, t)
    expect(tape.frame(0).tasks).toMatchObject([{ subject: 'one', status: 'in_progress' }])
    expect(tape.frame(1000).phase).toBe('victory')
    expect(tape.frame(4000).tasks).toMatchObject([{ subject: 'two', blocked: true }])
    expect(tape.frame(3000).tasks).toMatchObject([{ subject: 'one', status: 'completed' }])
    expect(tape.frame(2000).tasks).toMatchObject([{ subject: 'two', blocked: true }])
  })
})

describe('flight replay', () => {
  it('seeks in both directions across a long session without leaking present-day values', () => {
    const records = Array.from({ length: 330 }, (_, i) => record(i, 'assistant', { outTokens: i + 1, inTokens: 5 }))
    const tape = makeReplay(live, records.reverse(), t)
    expect(tape.bars.reduce((sum, n) => sum + n)).toBe(330)
    for (const n of [1, 330, 129, 128, 259, 11, 330, 1]) {
      const current = tape.frame((n - 1) * 200)
      expect(current.totals).toMatchObject({ outTokens: n * (n + 1) / 2, assistantMessages: n, inTokens: 5 * n })
      expect(current.agents[0].recent).toHaveLength(Math.min(32, n))
      expect(current.bestCombo).toBe(n)
    }
  })

  it('introduces a child at its recorded arrival and keeps combo windows on source time', () => {
    const tape = makeReplay(live, [
      record(0, 'turn-start'), record(1, 'subagent', { childId: 'bee', name: 'worker' }),
      record(2, 'assistant', { time: 96100, outTokens: 1 }), record(3, 'turn-end', { time: 96200 }),
    ], t)
    expect(tape.frame(0).agents).toHaveLength(1)
    expect(tape.frame(200).agents[1]).toMatchObject({ running: false, toolCalls: 0 })
    expect(tape.frame(2000)).toMatchObject({ lastAt: 96100, combo: 1, phase: 'working' })
    expect(tape.frame(tape.duration)).toMatchObject({ phase: 'idle', totals: { turns: 1 } })
    expect(tape.duration).toBeLessThan(5000)
  })

  it('removes deleted team tasks and retains their earlier states on rewind', () => {
    const changes = ['pending', 'completed', 'deleted'].map((status, seq) => {
      const state = applyHiveEvent(initialHiveState(0), row(seq, 'team/task', { task: { id: 'x', subject: 'work', status } }).event)
      return { id: 'lead', event: state.recent[0] }
    })
    const tape = makeReplay(live, changes, t)
    expect(tape.frame(2000).tasks).toEqual([])
    expect(tape.frame(1000).phase).toBe('victory')
    expect(tape.frame(0).tasks[0].status).toBe('pending')
  })

  it('freezes the animation clock on pause and clamps fast-forward at the end', () => {
    const clock = { position: 240, stamp: 10, speed: 4, playing: true, duration: 2000 }
    expect(positionAt(clock, 110)).toBe(640)
    expect(positionAt({ ...clock, playing: false }, 110)).toBe(240)
    expect(positionAt(clock, 11000)).toBe(2000)
  })
})
