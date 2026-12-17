import { createElement as h } from 'react'
import { HiveFullView, HiveMiniView } from './components/HiveView'
import { AtlasFullView, AtlasMiniView } from './components/AtlasView'
import { useHiveTheme } from './preferences'
import { DICTS, NS } from './i18n'
import { GardenMark } from './components/GardenView'
import styles from './styles.css'

export const name = 'dsh-hive-link'

export const inject = ['slots', 'locale', 'remote', 'remote.session']

const TAB_ID = 'hive'
const SIDEBAR_ID = 'dsh-hive'
const SIDEBAR_KIND = 'dsh-hive'

type ProjectionReader = (key: string) => unknown

interface ViewSlotProps {
  sessionId?: string
  useProjection?: ProjectionReader
}

// One router for both themes: the choice lives in browser preferences and
// applies to every open view without touching the session.
function ThemedFullView(props: ViewSlotProps & { client: unknown }) {
  const theme = useHiveTheme()
  const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''
  return theme === 'atlas'
    ? h(AtlasFullView, { key: sessionId, client: props.client as never, sessionId, useProjection: props.useProjection })
    : h(HiveFullView, { key: sessionId, client: props.client as never, sessionId })
}

function ThemedMiniView(props: ViewSlotProps & { client: unknown }) {
  const theme = useHiveTheme()
  const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''
  return theme === 'atlas'
    ? h(AtlasMiniView, { key: sessionId, client: props.client as never, sessionId, useProjection: props.useProjection })
    : h(HiveMiniView, { key: sessionId, client: props.client as never, sessionId })
}

interface ClientCtx {
  effect(effect: () => (() => void) | void, label?: string): unknown
  inject(deps: string[], callback: (ctx: ClientCtx & { slots: any; locale: any; sidebarRightTabs?: any }) => (() => void) | void): unknown
  locale: {
    register(ns: string, dicts: Record<string, Record<string, string>>): () => void
    bind(ns: string): (key: string, params?: Record<string, string | number>) => string
  }
  slots: {
    inject(key: string, callback: () => (() => void) | void): unknown
    register(options: Record<string, unknown>, view: (props: any) => unknown): () => void
  }
  get(name: string): unknown
}

function installStyles(ctx: ClientCtx): void {
  ctx.effect(() => {
    if (typeof document === 'undefined') return
    const existing = document.querySelector('style[data-dsh-hive-link]')
    if (existing !== null) existing.remove()
    const style = document.createElement('style')
    style.setAttribute('data-dsh-hive-link', '')
    style.textContent = styles
    document.head.appendChild(style)
    return () => { style.remove() }
  }, 'dsh-hive-link: styles')
}

function registerSidebar(ctx: ClientCtx): () => void {
  const fiber = ctx.inject(['sidebarRightTabs'], (raw) => {
    const tabs = raw.sidebarRightTabs
    const disposers: (() => void)[] = []
    const own = (result: unknown): void => {
      if (typeof result === 'function') disposers.push(result as () => void)
    }
    try {
      if (tabs === undefined || tabs === null || typeof tabs.register !== 'function') return
      const label = (): string => raw.locale.bind(NS)('tab.title')
      own(tabs.register({
        id: SIDEBAR_ID,
        kind: SIDEBAR_KIND,
        title: label,
        guide: [{
          id: SIDEBAR_ID,
          order: 32,
          title: label,
          description: () => raw.locale.bind(NS)('sidebar.guideDescription'),
          icon: GardenMark,
        }],
      }))
      own(raw.slots.inject('sidebar.right.pane.tab', () => raw.slots.register(
        { name: 'sidebar.right.pane.tab', key: SIDEBAR_ID, locale: NS },
        (props: ViewSlotProps) => h(ThemedMiniView, { key: props.sessionId, ...props, client: ctx }),
      )))
      own(raw.slots.inject('sidebar.right.pane.tab.title', () => raw.slots.register(
        { name: 'sidebar.right.pane.tab.title', key: SIDEBAR_ID },
        () => {
          const t = raw.locale.bind(NS)
          return h('span', { className: 'hv-tab-title' }, h(GardenMark), h('span', { className: 'hv-tab-title-label' }, t('tab.title')))
        },
      )))
    } catch {
      for (const dispose of disposers.splice(0)) {
        try {
          dispose()
        } catch {
          /* ignore partial teardown */
        }
      }
      return
    }
    return () => {
      for (const dispose of disposers.splice(0)) {
        try {
          dispose()
        } catch {
          /* ignore teardown failure */
        }
      }
    }
  })
  const handle = fiber as { dispose?: () => unknown } | undefined
  return () => { void handle?.dispose?.() }
}

export function apply(ctx: ClientCtx): void {
  installStyles(ctx)
  ctx.effect(() => ctx.locale.register(NS, DICTS), 'dsh-hive-link: dictionaries')

  const label = (): string => ctx.locale.bind(NS)('tab.title')
  ctx.slots.inject('conversation.view', () => ctx.slots.register(
    { name: 'conversation.view', id: TAB_ID, order: 40, locale: NS, label },
    (props: ViewSlotProps) => h(ThemedFullView, { key: props.sessionId, ...props, client: ctx }),
  ))

  ctx.effect(() => registerSidebar(ctx), 'dsh-hive-link: sidebar tab')
}
