import { describe, expect, it } from 'vitest'
import {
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
} from '../src/client/atlas'
import { buildFamily, type HiveAgentView, type HiveTotals } from '../src/client/model'
import type { HiveEvent } from '../src/shared/hive'

function agent(id: string, extra: Partial<HiveAgentView> = {}): HiveAgentView {
  return {
    id,
    displayName: id,
    isLead: false,
    running: false,
    failed: false,
    hue: 30,
    code: 'AA',
    tokensIn: 0,
    tokensOut: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    toolCalls: 0,
    toolErrors: 0,
    writeOps: 0,
    assistantMessages: 0,
    compactions: 0,
    reclaimedTokens: 0,
    files: [],
    messages: [],
    open: [],
    recent: [],
    updatedAt: 0,
    ...extra,
  }
}

function event(seq: number, kind: HiveEvent['kind'], extra: Partial<HiveEvent> = {}): HiveEvent {
  return { seq, time: 1000 + seq, kind, ...extra }
}

describe('atlas context facts', () => {
  it('prefers live pressure and breakdown, then falls back to folded values', () => {
    const lead = agent('lead', { contextWindow: 1000, pressureTokens: 300 })
    const live = contextFactsOf(lead, {
      pressure: { contextWindow: 2000, projectedTokens: 900, pressureTokens: 800 },
      breakdown: { systemTokens: 100, toolsTokens: 200, messageTokens: 600 },
    }, 'lead')
    expect(live).toMatchObject({ window: 2000, used: 900, percent: 45 })
    expect(live.breakdown).toEqual({ system: 100, tools: 200, message: 600 })

    const folded = contextFactsOf(lead, {
      pressure: { contextWindow: 2000, projectedTokens: 900 },
    }, 'other')
    expect(folded).toMatchObject({ window: 1000, used: 300, percent: 30 })
    expect(folded.breakdown).toBeUndefined()
  })

  it('reports cache hit share and ignores absent usage', () => {
    const lead = agent('lead', { tokensIn: 100, cacheReadTokens: 300, cacheWriteTokens: 100 })
    expect(cacheHitPercentOfAgent(lead)).toBe(60)
    expect(cacheHitPercentOfAgent(agent('empty'))).toBeUndefined()
    const totals = { inTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } as unknown as HiveTotals
    expect(cacheHitPercentOfTotals(totals)).toBeUndefined()
  })
})

describe('atlas family ledgers', () => {
  it('carries the extended hive projection fields into the family view', () => {
    const family = buildFamily({
      byId: {
        lead: {
          id: 'lead', displayTitle: 'Mission', running: true, blank: false, updatedAt: 10,
          projectionValues: {
            hive: {
              v: 2, cut: 0,
              counts: {
                inTokens: 10, outTokens: 20, cacheReadTokens: 30, cacheWriteTokens: 4, reasoningTokens: 5,
                toolCalls: 2, toolErrors: 0, assistantMessages: 1, userMessages: 1, steps: 2, turns: 1, writeOps: 1,
                compactions: 1, reclaimedTokens: 77,
              },
              open: [], recent: [], contextWindow: 1000, pressureTokens: 300, model: 'm',
              files: [{ path: '/a.ts', name: 'a.ts', reads: 1, writes: 1, lastAt: 5 }],
              messages: [{ seq: 3, time: 6, to: 'scout', text: 'hi' }],
            },
          },
        },
      },
    }, 'lead', (key) => key)
    expect(family.agents[0]).toMatchObject({
      contextWindow: 1000, pressureTokens: 300, model: 'm', compactions: 1, reclaimedTokens: 77,
      cacheReadTokens: 30, reasoningTokens: 5,
    })
    expect(family.agents[0]?.files[0]).toMatchObject({ name: 'a.ts', reads: 1, writes: 1 })
    expect(family.agents[0]?.messages[0]).toMatchObject({ to: 'scout', text: 'hi' })
    expect(family.totals).toMatchObject({ compactions: 1, reclaimedTokens: 77 })
  })

  it('merges files across agents and ranks the hottest flowers first', () => {
    const files = familyFilesOf([
      agent('a', { files: [{ path: '/x/a.ts', name: 'a.ts', reads: 1, writes: 0, lastAt: 10 }] }),
      agent('b', { files: [
        { path: '/x/a.ts', name: 'a.ts', reads: 0, writes: 2, lastAt: 30 },
        { path: '/x/b.ts', name: 'b.ts', reads: 3, writes: 0, lastAt: 20 },
      ] }),
    ])
    expect(files.map(file => file.name)).toEqual(['a.ts', 'b.ts'])
    expect(files[0]).toMatchObject({ reads: 1, writes: 2, lastAt: 30, agents: ['a', 'b'] })
  })

  it('sorts messages newest first with the sender name attached', () => {
    const messages = familyMessagesOf([
      agent('lead', { displayName: '蜂后', messages: [{ seq: 1, time: 10, to: 'scout', text: 'go' }] }),
      agent('scout', { displayName: 'scout', messages: [{ seq: 2, time: 20, to: '蜂后', text: 'done' }] }),
    ])
    expect(messages.map(message => message.text)).toEqual(['done', 'go'])
    expect(messages[1]).toMatchObject({ from: '蜂后', to: 'scout' })
  })

  it('builds a lineage tree even when a parent is missing', () => {
    const nodes = lineageOf([
      agent('lead', { isLead: true }),
      agent('worker', { parentId: 'lead' }),
      agent('orphan', { parentId: 'missing' }),
    ], 'lead')
    expect(flattenLineage(nodes).map(node => node.agent.id)).toEqual(['lead', 'worker'])
    expect(flattenLineage(lineageOf([agent('solo')], 'unknown')).map(node => node.agent.id)).toEqual(['solo'])
  })

  it('collects compaction events and pressure samples from the recent ring', () => {
    const lead = agent('lead', {
      recent: [
        event(1, 'assistant', { pressureTokens: 100 }),
        event(2, 'compaction', { reclaimed: 40, pressureTokens: 60 }),
        event(3, 'assistant', { pressureTokens: 80 }),
      ],
    })
    expect(compactionEventsOf([lead])).toMatchObject([{ seq: 2, reclaimed: 40, pruned: false }])
    expect(pressureSeriesOf(lead).map(point => point.pressure)).toEqual([100, 60, 80])
  })

  it('normalizes turn outline entries defensively', () => {
    expect(readOutline([{ turn: 1, seq: 9, prompt: 'hi', response: 'there' }, null])).toEqual([
      { turn: 1, seq: 9, prompt: 'hi', response: 'there' },
    ])
    expect(readOutline('not an array')).toEqual([])
  })
})
