import { readLocal, writeLocal } from './utils'

export const HIVE_REPLAY_SPEED_KEY = 'dsh-hive.replaySpeed'

export const REPLAY_SPEEDS = [0.5, 1, 2, 4, 8, 16] as const

export const DEFAULT_REPLAY_SPEED = 1

export function getReplaySpeed(): number {
  const raw = Number(readLocal(HIVE_REPLAY_SPEED_KEY))
  return (REPLAY_SPEEDS as readonly number[]).includes(raw) ? raw : DEFAULT_REPLAY_SPEED
}

export function setReplaySpeed(next: number): void {
  if (!(REPLAY_SPEEDS as readonly number[]).includes(next)) return
  writeLocal(HIVE_REPLAY_SPEED_KEY, String(next))
}
