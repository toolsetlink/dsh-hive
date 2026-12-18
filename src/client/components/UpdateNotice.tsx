import { createElement as h, useEffect, useState } from 'react'
import type { Translate } from '../model'
import type { ClientCtxLike } from './HiveView'

const hour = 60 * 60 * 1000
let pending: Promise<string | null> | undefined
let expires = 0

function latestUpdate() {
  if (pending && Date.now() < expires) return pending
  expires = Infinity
  pending = fetch('api/dsh-hive-link/version', { method: 'POST', signal: AbortSignal.timeout(10000) })
    .then(async response => {
      if (!response.ok) throw new Error('Version check failed')
      const data = await response.json()
      expires = Date.now() + hour
      return typeof data?.latest === 'string' ? data.latest : null
    })
    .catch(() => {
      expires = Date.now() + 60000
      return null
    })
  return pending
}

export function UpdateNotice({ client, t }: { client: ClientCtxLike; t: Translate }) {
  const [latest, setLatest] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    const check = () => { void latestUpdate().then(value => { if (active) setLatest(value) }) }
    check()
    const timer = window.setInterval(() => { if (!document.hidden) check() }, 60000)
    return () => { active = false; window.clearInterval(timer) }
  }, [])

  if (!latest) return null
  return (
    <div className="hv-update" role="status">
      <a href="https://github.com/toolsetlink/dsh-hive-link/releases/latest" target="_blank" rel="noreferrer"
        onClick={event => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
          try {
            const navigation = client.get('pluginNavigation') as { openBundle?: (id: string) => void } | undefined
            if (!navigation?.openBundle) return
            navigation.openBundle('dsh-hive-link')
            event.preventDefault()
          } catch {
            // The release page remains available when the host cannot open plugin details.
          }
        }}>
        <span aria-hidden="true">↑</span>{t('update.available', { version: latest })}
      </a>
    </div>
  )
}
