import { useSyncExternalStore } from 'react'
import { readLocal, writeLocal } from './utils'

export const HIVE_THEME_KEY = 'dsh-hive.theme'
export const HIVE_REPLAY_SPEED_KEY = 'dsh-hive.replaySpeed'

export const HIVE_THEMES = ['garden', 'atlas'] as const

export type HiveTheme = (typeof HIVE_THEMES)[number]

export const DEFAULT_THEME: HiveTheme = 'garden'

export const REPLAY_SPEEDS = [0.5, 1, 2, 4, 8, 16] as const

export const DEFAULT_REPLAY_SPEED = 1

const listeners = new Set<() => void>()

function storedTheme(): HiveTheme {
  const raw = readLocal(HIVE_THEME_KEY)
  return raw === 'atlas' ? 'atlas' : 'garden'
}

let theme: HiveTheme = storedTheme()

function publish(): void {
  for (const listener of [...listeners]) {
    try {
      listener()
    } catch {
      /* a broken listener must never break preference changes */
    }
  }
}

export function subscribePreferences(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function getHiveTheme(): HiveTheme {
  return theme
}

export function setHiveTheme(next: HiveTheme): void {
  if (next === theme) return
  theme = next
  writeLocal(HIVE_THEME_KEY, next)
  publish()
}

export function useHiveTheme(): HiveTheme {
  return useSyncExternalStore(subscribePreferences, getHiveTheme, getHiveTheme)
}

export function getReplaySpeed(): number {
  const raw = Number(readLocal(HIVE_REPLAY_SPEED_KEY))
  return (REPLAY_SPEEDS as readonly number[]).includes(raw) ? raw : DEFAULT_REPLAY_SPEED
}

export function setReplaySpeed(next: number): void {
  if (!(REPLAY_SPEEDS as readonly number[]).includes(next)) return
  writeLocal(HIVE_REPLAY_SPEED_KEY, String(next))
  publish()
}

/** Restore the shipped defaults for every browser preference owned here. */
export function resetHivePreferences(): void {
  setHiveTheme(DEFAULT_THEME)
  setReplaySpeed(DEFAULT_REPLAY_SPEED)
}
