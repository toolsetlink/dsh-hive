import { describe, expect, it } from 'vitest'
import { applyHiveEvent, hiveProjectionDefinition, hiveViewOf, initialHiveState, isWriteTool, toolTargetOf } from '../src/host/hive'
import { HIVE_RECENT_MAX } from '../src/shared/hive'

function ev(seq: number, type: string, data: unknown, time = 1000 + seq) {
  return { seq, type, data, time }
}

describe('hive projection fold', () => {
  it('returns the same state reference for ignored and inherited events', () => {
    const state = initialHiveState(5)
    expect(applyHiveEvent(state, ev(5, 'assistant/attempt', {}))).toBe(state)
    expect(applyHiveEvent(state, ev(1, 'tool/call', { callId: 'old', name: 'bash', arguments: '{}' }))).toBe(state)
    expect(applyHiveEvent(state, null)).toBe(state)
  })

  it('pairs tool calls with results, including errors and duration', () => {
    let state = initialHiveState(0)
    state = applyHiveEvent(state, ev(1, 'tool/call', { callId: 'c1', name: 'read', arguments: '{"file_path":"/a/b/config.ts"}' }, 2000))
    expect(state.counts.toolCalls).toBe(1)
    expect(Object.values(state.inFlight)).toEqual([{ callId: 'c1', time: 2000, tool: 'read', target: 'config.ts' }])
    state = applyHiveEvent(state, ev(2, 'tool/result', { message: { toolCallId: 'c1', isError: true } }, 2750))
    expect(state.inFlight).toEqual({})
    expect(state.counts.toolErrors).toBe(1)
    expect(state.recent.at(-1)).toMatchObject({ kind: 'tool-end', tool: 'read', target: 'config.ts', ok: false, ms: 750, error: 'tool_error' })
  })

  it('counts write tools, assistant usage and team/catalog events', () => {
    let state = initialHiveState(0)
    state = applyHiveEvent(state, ev(1, 'tool/call', { callId: 'w', name: 'apply_patch', arguments: '{"patch":"*** Begin Patch"}' }))
    state = applyHiveEvent(state, ev(2, 'assistant/message', { usage: { inputTokens: 120, outputTokens: 34, cacheReadTokens: 5 } }))
    state = applyHiveEvent(state, ev(3, 'team/task', { task: { id: 't1', subject: 'Build the hive', status: 'in_progress', ownerName: 'worker-a', blockedBy: [] } }))
    state = applyHiveEvent(state, ev(4, 'subagent/catalog', { childId: 'child-9', name: 'worker-a', label: 'builder', mode: 'continuable' }))
    state = applyHiveEvent(state, ev(5, 'team/mode', { enabled: true }))
    expect(state.counts).toMatchObject({ toolCalls: 1, writeOps: 1, assistantMessages: 1, inTokens: 120, outTokens: 34, cacheReadTokens: 5 })
    expect(state.recent.map(e => e.kind)).toEqual(['tool-start', 'assistant', 'team-task', 'subagent', 'team-mode'])
    expect(state.recent[1]).toMatchObject({ outTokens: 34, inTokens: 120 })
    expect(state.recent[2]).toMatchObject({ taskId: 't1', subject: 'Build the hive', status: 'in_progress', ownerName: 'worker-a', blockedBy: 0 })
    expect(state.recent[3]).toMatchObject({ childId: 'child-9', name: 'worker-a', label: 'builder' })
  })

  it('keeps the recent ring bounded oldest-first', () => {
    let state = initialHiveState(0)
    for (let i = 0; i < HIVE_RECENT_MAX + 8; i += 1) {
      state = applyHiveEvent(state, ev(i + 1, 'step/start', {}))
    }
    expect(state.recent).toHaveLength(HIVE_RECENT_MAX)
    expect(state.recent[0]?.seq).toBe(9)
    expect(state.recent.at(-1)?.seq).toBe(HIVE_RECENT_MAX + 8)
    expect(state.counts.steps).toBe(HIVE_RECENT_MAX + 8)
  })

  it('removes the oldest in-flight call when the cap is reached', () => {
    let state = initialHiveState(0)
    for (let i = 0; i < 70; i += 1) {
      state = applyHiveEvent(state, ev(i + 1, 'tool/call', { callId: `c${i}`, name: 'bash', arguments: '{"command":"ls"}' }, 1000 + i))
    }
    expect(Object.keys(state.inFlight)).toHaveLength(64)
    expect(state.inFlight.c0).toBeUndefined()
    expect(state.inFlight.c69).toBeDefined()
  })

  it('produces a versioned wire view with open calls oldest first', () => {
    let state = initialHiveState(0)
    state = applyHiveEvent(state, ev(1, 'tool/call', { callId: 'b', name: 'bash', arguments: '{"command":"pnpm test\\nignored"}' }, 200))
    state = applyHiveEvent(state, ev(2, 'tool/call', { callId: 'a', name: 'read', arguments: '{"path":"x.ts"}' }, 100))
    const view = hiveViewOf(state)
    expect(view.v).toBe(2)
    expect(view.open.map(o => o.callId)).toEqual(['a', 'b'])
    expect(view.open[1]).toMatchObject({ tool: 'bash', target: 'pnpm test' })
    expect(JSON.parse(JSON.stringify(view))).toEqual(view)
    expect(hiveProjectionDefinition.key).toBe('hive')
  })

  it('folds the live context window, prompt pressure and model', () => {
    let state = initialHiveState(0)
    state = applyHiveEvent(state, ev(1, 'request/context', { provider: 'deepseek', model: 'deepseek-chat', contextWindow: 128000 }, 2000))
    expect(state.contextWindow).toBe(128000)
    expect(state.model).toBe('deepseek-chat')
    expect(state.recent.at(-1)).toMatchObject({ kind: 'context', window: 128000, model: 'deepseek-chat' })

    state = applyHiveEvent(state, ev(2, 'assistant/message', {
      usage: { inputTokens: 100, outputTokens: 10, cacheReadTokens: 20, cacheWriteTokens: 5 },
    }, 3000))
    expect(state.pressureTokens).toBe(125)
    expect(state.recent.at(-1)).toMatchObject({ kind: 'assistant', pressureTokens: 125, window: 128000 })
    const view = hiveViewOf(state)
    expect(view).toMatchObject({ contextWindow: 128000, pressureTokens: 125, model: 'deepseek-chat' })
    expect(JSON.parse(JSON.stringify(view))).toEqual(view)
  })

  it('records compaction seals and prunes with the tokens they reclaim', () => {
    let state = initialHiveState(0)
    state = applyHiveEvent(state, ev(1, 'request/context', { model: 'm', contextWindow: 1000 }, 1000))
    state = applyHiveEvent(state, ev(2, 'assistant/message', { usage: { inputTokens: 300, outputTokens: 10 } }, 2000))
    state = applyHiveEvent(state, ev(3, 'compaction/summary', { shadowedTokenCount: 200 }, 3000))
    expect(state.counts).toMatchObject({ compactions: 1, reclaimedTokens: 200 })
    expect(state.pressureTokens).toBe(100)
    expect(state.recent.at(-1)).toMatchObject({ kind: 'compaction', reclaimed: 200, pressureTokens: 100 })

    state = applyHiveEvent(state, ev(4, 'compaction/prune', { shadowedTokenCount: 50 }, 4000))
    expect(state.counts).toMatchObject({ compactions: 1, reclaimedTokens: 250 })
    expect(state.pressureTokens).toBe(50)
    expect(state.recent.at(-1)).toMatchObject({ kind: 'compaction', reclaimed: 50, pruned: true })
  })

  it('keeps a bounded file ledger and inter-agent message previews', () => {
    let state = initialHiveState(0)
    state = applyHiveEvent(state, ev(1, 'tool/call', { callId: 'r1', name: 'read', arguments: '{"file_path":"/repo/src/a.ts"}' }, 1000))
    expect(state.files).toEqual([{ path: '/repo/src/a.ts', name: 'a.ts', reads: 1, writes: 0, lastAt: 1000 }])
    expect(state.recent.at(-1)).toMatchObject({ kind: 'tool-start', target: 'a.ts', path: '/repo/src/a.ts', fileOp: 'read' })

    state = applyHiveEvent(state, ev(2, 'tool/call', { callId: 'w1', name: 'edit', arguments: '{"file_path":"/repo/src/a.ts"}' }, 2000))
    expect(state.files[0]).toMatchObject({ reads: 1, writes: 1, lastAt: 2000 })

    state = applyHiveEvent(state, ev(3, 'tool/call', { callId: 'm1', name: 'send_message', arguments: '{"agent":"scout-1","message":"check the comb"}' }, 3000))
    expect(state.recent.at(-1)).toMatchObject({ kind: 'tool-start', tool: 'send_message', target: 'scout-1', text: 'check the comb' })
    expect(state.messages).toEqual([{ seq: 3, time: 3000, to: 'scout-1', text: 'check the comb' }])
  })
})

describe('tool target hints', () => {
  it('prefers file basenames, then commands, then queries', () => {
    expect(toolTargetOf('read', '{"file_path":"/x/y/App.tsx"}')).toBe('App.tsx')
    expect(toolTargetOf('bash', '{"command":"git status --short"}')).toBe('git status --short')
    expect(toolTargetOf('grep', '{"pattern":"hive"}')).toBe('hive')
    expect(toolTargetOf('bash', 'not json')).toBeUndefined()
    expect(toolTargetOf('bash', '{"command":""}')).toBeUndefined()
  })

  it('recognizes the write tool family', () => {
    expect(isWriteTool('write')).toBe(true)
    expect(isWriteTool('edit')).toBe(true)
    expect(isWriteTool('apply_patch')).toBe(true)
    expect(isWriteTool('mcp:fs_write')).toBe(true)
    expect(isWriteTool('read')).toBe(false)
  })
})
