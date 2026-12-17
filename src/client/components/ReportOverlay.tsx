import { createElement as h, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, MutableRefObject } from 'react'
import {
  activeComboOf,
  bestWorkerOf,
  levelOf,
  type SwarmSnapshot,
  type Translate,
} from '../model'
import { formatCompact, formatDuration, formatInt } from '../utils'
import { reportElapsedOf, reportImageBlob, reportIsLive, reportPlainText } from '../reportImage'
import { IconClose, IconScroll } from '../icons'
import { cacheHitPercentOfTotals, familyFilesOf, familyMessagesOf } from '../atlas'

interface ReportProps {
  snapshot: SwarmSnapshot
  t: Translate
  onClose: () => void
  returnFocus?: MutableRefObject<HTMLElement | null>
  /** Show the extra Atlas ledger (compactions, cache, field, messages). */
  rich?: boolean
}

function ReportStat({ label, value, gold }: { label: string; value: string; gold?: boolean }) {
  return (
    <div className={`hv-report-stat${gold === true ? ' is-gold' : ''}`}>
      <span className="hv-report-stat-label">{label}</span>
      <strong className="hv-report-stat-value">{value}</strong>
    </div>
  )
}

function fallbackCopy(text: string): boolean {
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  } catch {
    return false
  }
}

export function ReportOverlay({ snapshot, t, onClose, returnFocus, rich }: ReportProps) {
  const [note, setNote] = useState<'copied' | 'requested' | 'failed' | null>(null)
  const closeRef = useRef<HTMLButtonElement | null>(null)
  const layerRef = useRef<HTMLDivElement | null>(null)
  const dialogRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    closeRef.current?.focus()
    return () => { returnFocus?.current?.focus() }
  }, [returnFocus])
  useEffect(() => {
    const layer = layerRef.current
    if (layer === null) return
    const changed: HTMLElement[] = []
    for (const child of Array.from(document.body.children)) {
      if (!(child instanceof HTMLElement) || child === layer || child.contains(layer)) continue
      if (!child.inert) {
        child.inert = true
        changed.push(child)
      }
    }
    return () => { for (const element of changed) element.inert = false }
  }, [])
  const trapTab = (event: ReactKeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Tab') return
    const root = dialogRef.current
    if (root === null) return
    const nodes = Array.from(root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )).filter(node => node.offsetParent !== null)
    if (nodes.length === 0) return
    const first = nodes[0] as HTMLElement
    const last = nodes[nodes.length - 1] as HTMLElement
    const active = document.activeElement
    if (event.shiftKey) {
      if (active === first || !(active !== null && root.contains(active))) {
        event.preventDefault()
        last.focus()
      }
    } else if (active === last) {
      event.preventDefault()
      first.focus()
    }
  }
  const done = snapshot.tasks.filter(task => task.status === 'completed').length
  const mvp = bestWorkerOf(snapshot.agents)
  const level = levelOf(snapshot.peakAgents || snapshot.agents.length)
  const elapsed = reportElapsedOf(snapshot)
  const liveCombo = activeComboOf(snapshot, Date.now())
  const clearNote = (): void => {
    window.setTimeout(() => setNote(null), 2200)
  }
  const copy = (): void => {
    const text = reportPlainText(snapshot, t)
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined
    if (clipboard !== undefined && typeof clipboard.writeText === 'function') {
      void clipboard.writeText(text).then(() => { setNote('copied'); clearNote() }, () => {
        setNote(fallbackCopy(text) ? 'copied' : 'failed'); clearNote()
      })
    } else {
      setNote(fallbackCopy(text) ? 'copied' : 'failed'); clearNote()
    }
  }
  const save = (): void => {
    void reportImageBlob(snapshot, t).then((blob) => {
      if (blob === null) {
        setNote('failed'); clearNote()
        return
      }
      try {
        const url = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = `dsh-hive-link-report-${new Date().toISOString().replace(/[:.]/g, '-')}.png`
        document.body.appendChild(anchor)
        anchor.click()
        anchor.remove()
        window.setTimeout(() => URL.revokeObjectURL(url), 5000)
        setNote('requested'); clearNote()
      } catch {
        setNote('failed'); clearNote()
      }
    })
  }
  const live = reportIsLive(snapshot)
  const richCache = cacheHitPercentOfTotals(snapshot.totals)
  const richFiles = rich === true ? familyFilesOf(snapshot.agents).length : 0
  const richMessages = rich === true ? familyMessagesOf(snapshot.agents).length : 0
  const reportTitle = t(live ? 'report.titleLive' : 'report.title')
  const reportSubtitle = t(!live ? 'report.subtitle' : snapshot.phase === 'idle' ? 'report.idle' : 'report.subtitleLive')
  return (
    <div ref={layerRef} className="hv-report-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section ref={dialogRef} className="hv-report" role="dialog" aria-modal="true" aria-label={reportTitle} onKeyDown={trapTab}>
        <button ref={closeRef} type="button" className="hv-icon-btn hv-report-x" onClick={onClose} aria-label={t('report.close')} title={t('report.close')}>
          <IconClose size={18} />
        </button>
        <header className="hv-report-head">
          <div className="hv-report-eyebrow">HIVE LINK  /  HARVEST</div>
          <h2 className="hv-report-title">{reportTitle}</h2>
          <div className="hv-report-mission">{snapshot.title}</div>
          <div className="hv-report-sub">
            <span>Lv.{level.level} {t(level.key)}</span>
            <span className="hv-report-sub-dot" />
            <span>{reportSubtitle}</span>
          </div>
        </header>
        <div className="hv-report-stats">
          <ReportStat label={t('report.stats.agents')} value={String(snapshot.peakAgents || snapshot.agents.length)} />
          <ReportStat label={t('report.stats.out')} value={formatCompact(snapshot.totals.outTokens)} gold />
          <ReportStat label={t('report.stats.tokens')} value={formatCompact(snapshot.totals.inTokens + snapshot.totals.outTokens)} />
          <ReportStat label={t('report.stats.tools')} value={formatInt(snapshot.totals.toolCalls)} />
          <ReportStat label={t('report.stats.writes')} value={formatInt(snapshot.totals.writeOps)} />
          <ReportStat label={t('report.stats.tasks')} value={snapshot.tasks.length > 0 ? `${done}/${snapshot.tasks.length}` : '—'} gold={snapshot.tasks.length > 0 && done === snapshot.tasks.length} />
          <ReportStat label={t('report.stats.errors')} value={formatInt(snapshot.totals.toolErrors)} />
          <ReportStat
            label={t('report.stats.bestCombo')}
            value={String(Math.max(snapshot.bestCombo, liveCombo))}
            gold={Math.max(snapshot.bestCombo, liveCombo) >= 12}
          />
        </div>
        <div className="hv-report-meta">
          <span>{t('report.stats.elapsed')} · {formatDuration(elapsed)}</span>
          <span>{t('theme.tasks')} · {snapshot.tasks.length > 0 ? `${done}/${snapshot.tasks.length}` : snapshot.agents.length > 1 ? t('hud.stat.noBoard') : t('report.noTasks')}</span>
        </div>
        {rich === true ? (
          <div className="hv-report-stats hv-report-stats-rich">
            <ReportStat label={t('report.stats.compactions')} value={formatInt(snapshot.totals.compactions)} />
            <ReportStat label={t('report.stats.reclaimed')} value={formatCompact(snapshot.totals.reclaimedTokens)} />
            <ReportStat label={t('report.stats.cache')} value={richCache === undefined ? '—' : `${Math.round(richCache)}%`} />
            <ReportStat label={t('report.stats.files')} value={formatInt(richFiles)} />
            <ReportStat label={t('report.stats.messages')} value={formatInt(richMessages)} />
          </div>
        ) : null}
        <div className="hv-report-lower">
          <div className="hv-report-card is-mvp">
            <div className="hv-report-card-title">{t('report.mvp')}</div>
            {mvp !== null ? (
              <>
                <div className="hv-report-mvp-name">{mvp.displayName}</div>
                <div className="hv-report-mvp-line">
                  {t('report.mvpLine', { name: mvp.displayName, tokens: formatCompact(mvp.tokensOut), tools: mvp.toolCalls }).replace(/^ · /, '')}
                  {mvp.label !== undefined ? <span className="hv-report-role">{mvp.label}</span> : null}
                </div>
              </>
            ) : (
              <div className="hv-report-mvp-line">{t('report.noTasks')}</div>
            )}
          </div>
          <div className="hv-report-card is-roster">
            <div className="hv-report-card-title">{t('report.members')}</div>
            <ul className="hv-report-roster">
              {snapshot.agents.slice(0, 8).map(agent => (
                <li key={agent.id}>
                  <span className="hv-report-roster-name">{agent.displayName}</span>
                  <span className="hv-report-roster-num">{formatCompact(agent.tokensOut)} · {agent.toolCalls}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <p className="hv-report-note">{t('report.observedNote')}</p>
        <footer className="hv-report-foot">
          <span className="hv-report-brand">{t('report.footer')}</span>
          <div className="hv-report-actions">
            {note !== null ? <span className={`hv-report-note-toast is-${note}`}>{t(note === 'copied' ? 'report.copied' : note === 'requested' ? 'report.saveRequested' : 'report.failed')}</span> : null}
            <button type="button" className="hv-btn" onClick={copy}>
              <IconScroll size={15} />
              {t('report.copy')}
            </button>
            <button type="button" className="hv-btn is-primary" onClick={save}>
              {t('report.save')}
            </button>
            <button type="button" className="hv-btn" onClick={onClose}>{t('report.close')}</button>
          </div>
        </footer>
      </section>
    </div>
  )
}
