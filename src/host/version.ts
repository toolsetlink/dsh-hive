import { version as current } from '../../package.json'

const registries = ['https://registry.npmjs.org', 'https://registry.npmmirror.com']
const hour = 60 * 60 * 1000

const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[\w.-]+)?(?:\+[\w.-]+)?$/

function isNewerRelease(latest: string, installed: string): boolean {
  const candidate = versionPattern.exec(latest)
  const existing = versionPattern.exec(installed)
  if (!candidate || candidate[4] || !existing) return false
  for (const n of [1, 2, 3]) {
    const difference = Number(candidate[n]) - Number(existing[n])
    if (difference !== 0) return difference > 0
  }
  return !!existing[4]
}

export function versionRoute() {
  let cached: Promise<string | null> | undefined
  let expires = 0
  let ready = false

  async function lookup(): Promise<string | null> {
    for (const registry of registries) {
      try {
        const response = await fetch(registry + '/dsh-hive-link/latest', { signal: AbortSignal.timeout(4000) })
        if (!response.ok) continue
        const data = await response.json()
        if (typeof data?.version !== 'string' || !versionPattern.test(data.version)) continue
        ready = true
        expires = Date.now() + hour
        return isNewerRelease(data.version, current) ? data.version : null
      } catch {
        // Try the mirror when the primary registry is unavailable.
      }
    }
    ready = false
    expires = Date.now() + 60000
    return null
  }

  return async () => {
    if (!cached || Date.now() >= expires) {
      expires = Infinity
      cached = lookup()
    }
    const latest = await cached
    return Response.json({ latest }, { headers: { 'cache-control': 'no-store' }, status: ready ? 200 : 503 })
  }
}
