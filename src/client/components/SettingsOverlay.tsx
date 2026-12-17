import { createElement as h, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, MutableRefObject } from 'react'
import { createPortal } from 'react-dom'
import { soundHub } from '../audio'
import type { Translate } from '../model'
import { IconClose, IconSettings } from '../icons'
import {
  getReplaySpeed,
  HIVE_THEMES,
  REPLAY_SPEEDS,
  resetHivePreferences,
  setHiveTheme,
  setReplaySpeed,
  useHiveTheme,
  type HiveTheme,
} from '../preferences'

function useSoundPrefs() {
  return useSyncExternalStore(soundHub.subscribe, soundHub.getSnapshot, soundHub.getSnapshot)
}

interface SettingsOverlayProps {
  t: Translate
  onClose: () => void
  returnFocus?: MutableRefObject<HTMLElement | null>
}

function ThemePreview({ theme }: { theme: HiveTheme }) {
  if (theme === 'atlas') {
    return (
      <span className="hv-theme-preview is-atlas" aria-hidden="true">
        <i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i />
      </span>
    )
  }
  return (
    <span className="hv-theme-preview is-garden" aria-hidden="true">
      <i /><i /><i />
      <b />
    </span>
  )
}

export function SettingsOverlay({ t, onClose, returnFocus }: SettingsOverlayProps) {
  const theme = useHiveTheme()
  const sound = useSoundPrefs()
  const [speed, setSpeed] = useState<number>(() => getReplaySpeed())
  const closeRef = useRef<HTMLButtonElement | null>(null)
  const dialogRef = useRef<HTMLElement | null>(null)
  const layerRef = useRef<HTMLDivElement | null>(null)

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

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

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

  const chooseTheme = (next: HiveTheme): void => { setHiveTheme(next) }
  const changeSpeed = (next: number): void => {
    setSpeed(next)
    setReplaySpeed(next)
  }
  const reset = (): void => {
    resetHivePreferences()
    soundHub.setEnabled(false)
    soundHub.setVolume(0.6)
    setSpeed(1)
    setReplaySpeed(1)
  }

  return (
    <div ref={layerRef} className="hv-settings-layer" role="presentation"
      onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
      <section ref={dialogRef} className="hv-settings" role="dialog" aria-modal="true" aria-labelledby="hv-settings-title" onKeyDown={trapTab}>
        <button ref={closeRef} type="button" className="hv-icon-btn hv-settings-x" onClick={onClose} aria-label={t('settings.close')} title={t('settings.close')}>
          <IconClose size={18} />
        </button>
        <header className="hv-settings-head">
          <div className="hv-settings-eyebrow">HIVE LINK / SETTINGS</div>
          <h2 id="hv-settings-title" className="hv-settings-title">{t('settings.title')}</h2>
          <p className="hv-settings-lead">{t('settings.lead')}</p>
        </header>

        <section className="hv-settings-section" aria-labelledby="hv-settings-theme">
          <div className="hv-settings-sectionhead">
            <h3 id="hv-settings-theme">{t('settings.theme')}</h3>
            <p>{t('settings.theme.hint')}</p>
          </div>
          <div className="hv-theme-choices" role="radiogroup" aria-label={t('settings.theme')}>
            {HIVE_THEMES.map(id => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={theme === id}
                className={`hv-theme-choice is-${id}${theme === id ? ' is-active' : ''}`}
                onClick={() => chooseTheme(id)}
              >
                <ThemePreview theme={id} />
                <span className="hv-theme-choice-body">
                  <span className="hv-theme-choice-title">
                    <strong>{t(`settings.theme.${id}`)}</strong>
                    {theme === id ? <em>{t('settings.currentTheme')}</em> : null}
                  </span>
                  <span className="hv-theme-choice-desc">{t(`settings.theme.${id}.desc`)}</span>
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className="hv-settings-section" aria-label={t('settings.sound')}>
          <div className="hv-settings-row">
            <div className="hv-settings-rowtext">
              <strong>{t('settings.sound')}</strong>
              <span>{t('settings.sound.hint')}</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={sound.enabled}
              aria-label={t('settings.sound')}
              className={`hv-switch${sound.enabled ? ' is-on' : ''}`}
              onClick={() => soundHub.toggle()}
            ><i /></button>
          </div>
          <div className="hv-settings-row is-slider">
            <label className="hv-settings-rowtext" htmlFor="hv-settings-volume">
              <strong>{t('settings.volume')}</strong>
              <span>{Math.round(sound.volume * 100)}%</span>
            </label>
            <input
              id="hv-settings-volume"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={sound.volume}
              disabled={!sound.enabled}
              aria-label={t('settings.volume')}
              onChange={event => soundHub.setVolume(Number(event.target.value))}
            />
          </div>
          <div className="hv-settings-row is-slider">
            <div className="hv-settings-rowtext">
              <strong>{t('settings.replaySpeed')}</strong>
              <span>{t('settings.replaySpeed.hint')}</span>
            </div>
            <select value={speed} aria-label={t('settings.replaySpeed')} onChange={event => changeSpeed(Number(event.target.value))}>
              {REPLAY_SPEEDS.map(value => <option key={value} value={value}>{value}×</option>)}
            </select>
          </div>
        </section>

        <footer className="hv-settings-foot">
          <button type="button" className="hv-btn" onClick={reset}>{t('settings.reset')}</button>
          <span className="hv-settings-note">{t('settings.persistNote')}</span>
          <button type="button" className="hv-btn is-primary" onClick={onClose}>{t('settings.done')}</button>
        </footer>
      </section>
    </div>
  )
}

export function SettingsButton({ t, className }: { t: Translate; className?: string }) {
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const close = (): void => setOpen(false)
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={className ?? 'hv-pillbtn'}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={t('settings.open')}
        title={t('settings.open')}
      >
        <IconSettings size={15} />
      </button>
      {open ? createPortal(
        h(SettingsOverlay, { t, onClose: close, returnFocus: buttonRef }),
        document.body,
      ) : null}
    </>
  )
}
