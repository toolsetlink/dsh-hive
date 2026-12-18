import { afterEach, describe, expect, it, vi } from 'vitest'
import { version } from '../package.json'
import { versionRoute } from '../src/host/version'

describe('Hive version route', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('reports a newer release and shares one registry lookup across concurrent views', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ version: '999.1.0' }))
    vi.stubGlobal('fetch', fetch)
    const route = versionRoute()
    const results = await Promise.all([route(), route()])
    await expect(results[0].json()).resolves.toEqual({ latest: '999.1.0' })
    await expect(results[1].json()).resolves.toEqual({ latest: '999.1.0' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each([version, '0.0.0-stage'])('hides the notice when npm returns %s', async version => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ version })))
    const response = await versionRoute()()
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ latest: null })
  })

  it('tries the mirror and retries an offline check after a minute', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ version: '999.1.0' }))
    vi.stubGlobal('fetch', fetch)
    const route = versionRoute()
    expect((await route()).status).toBe(503)
    expect((await route()).status).toBe(503)
    expect(fetch).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(60000)
    const response = await route()
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ latest: '999.1.0' })
    expect(fetch.mock.calls[3][0]).toContain('registry.npmmirror.com')
  })
})
