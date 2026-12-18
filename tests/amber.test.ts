import { describe, expect, it, vi } from 'vitest'
import { contextFactsOf, estimatedReserve } from '../src/client/atlas'
import { buildFamily, type SwarmSnapshot } from '../src/client/model'
import {
  amberReport,
  buildAmber,
  fieldAt,
  homecomingOf,
  liveAction,
  readAmberAgent,
  filesAt,
  pointAt,
  cellsOf,
  segmentsOf,
} from '../src/client/amber'

const t = (key: string) => key
const signal = new AbortController().signal
const live: SwarmSnapshot = {
  ...buildFamily({ byId: { lead: { id: 'lead' } } }, 'lead', t),
  phase: 'idle',
  combo: 0,
  comboAt: 0,
  bestCombo: 0,
  peakAgents: 1,
  observed: true,
  broadcasts: [],
  eventTimes: [],
}
const agent = live.agents[0]
function row(seq: number, type: string, data = {}, surfaceOp?: unknown) {
  return { event: { seq, type, time: seq * 100, data, surfaceOp } }
}
function page(cursor: number, records: ReturnType<typeof row>[], hasMore = false) {
  return { ok: true, value: { cursor, records, hasMore } }
}
const client = (events: ReturnType<typeof vi.fn>) => ({ get: () => ({ session: { events } }) })
const text = (value: string) => [{ type: 'text', text: value }]
const call = (n: number, name: string, args: object) =>
  row(n, 'tool/call', { name, arguments: JSON.stringify(args), callId: 'c' + n })
const result = (n: number, callId: number, isError = false) =>
  row(
    n,
    'tool/result',
    {
      message: { toolCallId: 'c' + callId, isError, content: text('private data') },
    },
    'append'
  )
const windowRow = row(0, 'request/context', { contextWindow: 1000, model: 'first' })
const promptRow = row(3, 'assistant/message', { usage: { inputTokens: 480, cacheReadTokens: 20 } })
const seal = row(4, 'compaction/summary', {
  shadowedTokenCount: 250,
  shadowedRange: { start: 2, end: 2 },
  shadowedSeqs: [2],
})
const replace = { op: 'replace', startSeq: 2, endSeq: 2 }

describe('amber hive · event time', () => {
  it('shares one flower per file across workers and respects the replay cursor', async () => {
    const worker = { ...agent, id: 'child', isLead: false, parentId: agent.id }
    const events = vi.fn()
      .mockResolvedValueOnce(page(7, [
        call(4, 'edit', { file_path: 'a.ts' }), result(5, 4),
        call(6, 'edit', { file_path: 'a.ts' }), result(7, 6, true),
      ]))
      .mockResolvedValueOnce(page(9, [
        call(0, 'read', { file_path: 'a.ts' }), result(1, 0),
        call(2, 'read', { file_path: 'b.ts' }), result(3, 2),
        call(8, 'read', { file_path: 'a.ts' }), result(9, 8),
      ]))
    const logs = new Map([
      [agent.id, await readAmberAgent(client(events), agent, signal)],
      [worker.id, await readAmberAgent(client(events), worker, signal)],
    ])
    const tape = buildAmber({ ...live, agents: [agent, worker] }, logs, t, {})
    const edit = tape.traces.get(agent.id)!.points[0]
    const first = tape.traces.get(worker.id)!.points[0]
    expect(fieldAt(tape, first.at - 1)).toEqual([])
    expect(fieldAt(tape, edit.at)[0]).toMatchObject({ reads: 1, writes: 0, first: first.at, pending: 1, failed: 0 })
    expect(fieldAt(tape, Infinity)).toMatchObject([
      { name: 'a.ts', reads: 2, writes: 1, firstAt: 0, lastAt: 900, pending: 0, failed: 1 },
      { name: 'b.ts', reads: 1, writes: 0 },
    ])
    expect(amberReport(tape).files).toBe(2)
  })

  it('leaves a letter only between a successful return and the next departure', async () => {
    const events = vi.fn().mockResolvedValue(page(6, [
      row(0, 'turn/start'), row(1, 'turn/end'),
      row(2, 'turn/start'), row(3, 'turn/end', { reason: { kind: 'error' } }),
      row(4, 'turn/start'), row(5, 'turn/end', { reason: { kind: 'interrupted' } }),
    ]))
    const log = await readAmberAgent(client(events), agent, signal)
    const trace = buildAmber(live, new Map([['lead', log]]), t, {}).traces.get('lead')!
    expect(trace.points.map(p => homecomingOf(trace, p.at)?.event.seq)).toEqual([
      undefined, 1, undefined, undefined, undefined, undefined,
    ])
    expect(homecomingOf(trace, Infinity)).toBeUndefined()
  })

  it('joins a replacement across pages, subtracts the summary cost and restores the original comb on rewind', async () => {
    const events = vi
      .fn()
      .mockResolvedValueOnce(
        page(
          6,
          [
            row(5, 'user/message', { content: text('abcdabcd') }, replace),
            row(6, 'request/context', { contextWindow: 2000, model: 'second' }),
          ],
          true
        )
      )
      .mockResolvedValueOnce(
        page(6, [
          windowRow,
          row(1, 'turn/start', { turn: 1 }),
          row(2, 'user/message', { content: text('x'.repeat(968)), source: { kind: 'skill-invocation' } }, 'append'),
          promptRow,
          seal,
        ])
      )
    const log = await readAmberAgent(client(events), agent, signal)
    expect(JSON.stringify(log)).not.toContain('abcdabcd')
    const tape = buildAmber(live, new Map([['lead', log]]), t, {
      outline: [{ turn: 1, seq: 1, prompt: 'A', response: 'B' }],
    })
    const trace = tape.traces.get('lead')!
    expect(trace.chapters[0]).toMatchObject({ prompt: 'A' })
    expect(trace.flags.map((p) => p.flag)).toEqual(['skill', 'seal', 'model'])
    const moment = trace.flags[1].at
    expect(pointAt(trace, moment)?.context).toMatchObject({ used: 260, window: 1000 })
    expect(pointAt(trace, moment)?.event.reclaimed).toBe(240)
    expect(pointAt(trace, moment)?.prior?.context.percent).toBe(50)
    expect(amberReport(tape)).toMatchObject({ reclaimed: 240, files: 0 })
    expect(tape.timeline.frame(tape.timeline.duration).totals.reclaimedTokens).toBe(240)
    expect(pointAt(trace, moment - 1)?.context).toMatchObject({ used: 500, window: 1000 })
    expect(tape.timeline.frame(moment - 1).totals.compactions).toBe(0)
    expect(pointAt(trace, Infinity)?.context.window).toBe(2000)
  })

  it('does not claim a net reduction when no matching replacement is available', async () => {
    const events = vi.fn().mockResolvedValue(page(4, [windowRow, promptRow, seal]))
    const log = await readAmberAgent(client(events), agent, signal)
    const tape = buildAmber(live, new Map([['lead', log]]), t, {})
    expect(amberReport(tape).reclaimed).toBeUndefined()
    const trace = tape.traces.get('lead')!
    expect(trace.flags[0].event.reclaimed).toBeUndefined()
    expect(trace.flags[0].context.used).toBe(500)
  })

  it('counts completed calls only, including failures and multi-file patches, and never shows later visits', async () => {
    const events = vi
      .fn()
      .mockResolvedValueOnce(
        page(
          8,
          [
            result(4, 3, true),
            call(5, 'apply_patch', {
              patch: '*** Begin Patch\n*** Update File: a.ts\n+secret code\n*** Add File: b.ts\n*** End Patch',
            }),
            result(6, 5),
            call(7, 'grep', { path: 'src', pattern: 'foo' }),
            result(8, 7),
          ],
          true
        )
      )
      .mockResolvedValueOnce(
        page(8, [windowRow, call(1, 'read', { file_path: 'a.ts' }), result(2, 1), call(3, 'edit', { file_path: 'a.ts' })])
      )
    const log = await readAmberAgent(client(events), agent, signal)
    expect(JSON.stringify(log)).not.toMatch(/secret code|private data/)
    const trace = buildAmber(live, new Map([['lead', log]]), t, {}).traces.get('lead')!
    const at = (seq: number) => trace.points.find((p) => p.event.seq === seq)!.at
    expect(filesAt(trace, at(1))).toMatchObject([{ path: 'a.ts', pending: 1, reads: 0 }])
    expect(filesAt(trace, at(4))).toMatchObject([
      { path: 'a.ts', reads: 1, writes: 0, failed: 1, firstAt: 100, lastAt: 400 },
    ])
    expect(filesAt(trace, Infinity)).toMatchObject([
      { path: 'a.ts', reads: 1, writes: 1, failed: 1 },
      { path: 'b.ts', writes: 1 },
    ])
    expect(filesAt(trace, at(0))).toEqual([])
    expect(filesAt(trace, at(2))[0].failed).toBe(0)
  })

  it('prices a pruned result once, even when the replacement arrives in a later refresh', async () => {
    const events = vi
      .fn()
      .mockResolvedValueOnce(
        page(4, [
          windowRow,
          call(1, 'read', { file_path: 'log.ts' }),
          result(2, 1),
          promptRow,
          row(4, 'compaction/prune', { shadowedTokenCount: 11, shadowedRange: { start: 2, end: 2 }, shadowedSeqs: [2] }),
        ])
      )
      .mockResolvedValueOnce(
        page(5, [row(5, 'tool/result', { message: { content: text('…'), toolCallId: 'c1' } }, replace)])
      )
    const previous = await readAmberAgent(client(events), agent, signal)
    const log = await readAmberAgent(client(events), agent, signal, previous)
    const tape = buildAmber(live, new Map([['lead', log]]), t, {})
    const trace = tape.traces.get('lead')!
    expect(trace.flags.map((p) => p.flag)).toEqual(['prune'])
    expect(trace.flags[0]).toMatchObject({ delta: -2, replaced: 11, summary: 9, context: { used: 498 } })
    expect(filesAt(trace, Infinity)).toMatchObject([{ path: 'log.ts', reads: 1 }])
    expect(amberReport(tape)).toMatchObject({ files: 1, reclaimed: 2 })
    expect(tape.timeline.frame(tape.timeline.duration).totals.compactions).toBe(0)
  })

  it('tracks usage in packed stream chunks and clears an obsolete window when changing models', async () => {
    const usage = { inputTokens: 140, cacheReadTokens: 60, outputTokens: 9, reasoningTokens: 5 }
    const stream = [{ type: 'chunk', chunk: { type: 'usage', usage } }]
    const events = vi
      .fn()
      .mockResolvedValue(
        page(4, [
          windowRow,
          row(1, 'assistant/attempt', { stream }),
          row(2, 'assistant/message', { stream }),
          row(3, 'request/context', { model: 'first', contextWindow: 1000 }),
          row(4, 'request/context', { model: 'second' }),
        ])
      )
    const log = await readAmberAgent(client(events), agent, signal)
    const tape = buildAmber(live, new Map([['lead', log]]), t, {})
    const trace = tape.traces.get('lead')!
    expect(trace.points[1].context.used).toBe(200)
    expect(trace.flags.map((p) => p.flag)).toEqual(['model'])
    expect(trace.flags[0].context.window).toBeUndefined()
    expect(tape.timeline.frame(tape.timeline.duration).agents[0]).toMatchObject({ cacheReadTokens: 60, reasoningTokens: 5 })
  })

  it('marks task completions once across repeated tree snapshots', async () => {
    const tree = (status: string) => ({ tree: { id: 'todo', tasks: [{ id: 't', title: 'Review', status }] } })
    const events = vi
      .fn()
      .mockResolvedValue(
        page(3, [
          row(1, 'plugin:timeline/tree', tree('active')),
          row(2, 'plugin:timeline/tree', tree('done')),
          row(3, 'plugin:timeline/tree', tree('done')),
        ])
      )
    const log = await readAmberAgent(client(events), agent, signal)
    const trace = buildAmber(live, new Map([['lead', log]]), t, {}).traces.get('lead')!
    expect(trace.flags).toHaveLength(1)
    expect(trace.flags[0]).toMatchObject({ flag: 'task', event: { seq: 2, subject: 'Review' } })
  })

  it('keeps the outline turn number and does not invent a full ledger when history is unavailable', async () => {
    const events = vi.fn().mockResolvedValue({ ok: false })
    const log = await readAmberAgent(
      client(events),
      {
        ...agent,
        recent: [{ seq: 37, time: 2000, kind: 'turn-start' }],
      },
      signal
    )
    const tape = buildAmber(live, new Map([['lead', log]]), t, {
      outline: [{ turn: 8, seq: 37, prompt: 'Check the painting', response: '' }],
    })
    expect(tape.partial).toBe(true)
    expect(tape.traces.get('lead')!.chapters[0].turn).toBe(8)
    expect(amberReport(tape)).toEqual({ files: undefined, reclaimed: undefined })
  })

  it('separates simultaneous tool results and steps and keeps the last action visible through request bookkeeping', async () => {
    const start = row(3, 'step/start', { turn: 1, step: 2 })
    const header = row(4, 'request/header', { header: { tools: [] } })
    start.event.time = header.event.time = 200
    const events = vi
      .fn()
      .mockResolvedValue(
        page(4, [row(0, 'turn/start', { turn: 1 }), call(1, 'edit', { file_path: 'view.ts' }), result(2, 1), start, header])
      )
    const log = await readAmberAgent(client(events), agent, signal)
    const trace = buildAmber(live, new Map([['lead', log]]), t, {}).traces.get('lead')!
    const write = trace.flags[0]
    expect(pointAt(trace, write.at)?.flag).toBe('write')
    expect(pointAt(trace, Infinity)?.step).toBe(2)
    expect(liveAction(trace)).toBe(write)
  })

  it('appends a new tail once and never attributes data from the future to a replay point', async () => {
    const events = vi
      .fn()
      .mockResolvedValueOnce(page(3, [windowRow, promptRow]))
      .mockResolvedValueOnce(page(4, [promptRow, row(4, 'assistant/message', { usage: { inputTokens: 640 } })], true))
    const previous = await readAmberAgent(client(events), agent, signal)
    const next = await readAmberAgent(client(events), agent, signal, previous)
    const trace = buildAmber(live, new Map([['lead', next]]), t, { pressure: { projectedTokens: 999 } }).traces.get('lead')!
    expect(trace.points.map((p) => p.event.seq)).toEqual([0, 3, 4])
    expect(trace.points[1].context.used).toBe(500)
    expect(trace.points[2].context.used).toBe(640)
    expect(events).toHaveBeenCalledTimes(2)
  })
})

describe('amber comb', () => {
  it('keeps normalized categories, free space and reserve within exactly 100 cells', () => {
    const parts = segmentsOf({
      window: 128000,
      used: 105000,
      reserve: 12000,
      breakdown: { system: 7000, tools: 9000, message: 89000, injection: 6000 },
    })
    expect(parts.map((p) => p.tokens)).toEqual([7000, 9000, 6000, 83000, 11000, 12000])
    expect(cellsOf(parts)).toHaveLength(100)
    expect(cellsOf(parts).filter((k) => k !== 'free' && k !== 'reserve')).toHaveLength(82)
  })
  it('uses the optional injection projection only for the current agent, and shows reserve only with usable parameters', () => {
    const projections = {
      pressure: { contextWindow: 1_000_000, projectedTokens: 20000 },
      breakdown: { systemTokens: 4000, toolsTokens: 6000, messageTokens: 10000 },
      timeline: { maxOutputTokens: 32000, current: { inject: 50, skill: 100, user: 150, tool: 200 } },
    }
    const facts = contextFactsOf(agent, projections, 'lead')
    expect(facts.breakdown?.injection).toBe(3000)
    expect(facts.reserve).toBe(200000)
    expect(contextFactsOf(agent, projections, 'worker').breakdown).toBeUndefined()
    expect(estimatedReserve(128000, undefined)).toBeUndefined()
    expect(estimatedReserve(32768, 8192)).toBeUndefined()
  })

  it('distinguishes missing data, zero usage, unclassified tokens and an overfull window', () => {
    expect(cellsOf(segmentsOf({})).every((k) => k === 'unknown')).toBe(true)
    expect(cellsOf(segmentsOf({ window: 100, used: 0 })).every((k) => k === 'free')).toBe(true)
    expect(cellsOf(segmentsOf({ window: 100, used: 115, reserve: 20 })).every((k) => k === 'used')).toBe(true)
  })
})
