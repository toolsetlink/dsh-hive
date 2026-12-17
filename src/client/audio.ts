import type { StoreSignal, SwarmStore } from './store'
import { clamp, readLocal, writeLocal } from './utils'

export interface SoundPrefs {
  enabled: boolean
  volume: number
}

interface Source {
  store: SwarmStore
  priority: number
  order: number
  off: () => void
}

type AudioContextCtor = typeof AudioContext

function audioCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor }
  return w.AudioContext ?? w.webkitAudioContext ?? null
}

const SOUND_KEY = 'dsh-hive.sound'
const VOLUME_KEY = 'dsh-hive.volume'

/**
 * One sound engine shared by the command center and the sidebar. Only the
 * highest-priority attached store feeds sound, so two open surfaces never
 * double-trigger ticks.
 */
class SoundHub {
  private enabled: boolean

  private volume: number

  private snapshot: SoundPrefs

  private readonly listeners = new Set<() => void>()

  private readonly sources = new Set<Source>()

  private order = 0

  private muted = 0

  private ctx: AudioContext | null = null

  private master: GainNode | null = null

  private ambientGain: GainNode | null = null

  private ambientOsc: OscillatorNode[] = []

  private ambientTimer: ReturnType<typeof setInterval> | null = null

  private lastTickAt = 0

  private lastPingAt = 0

  constructor() {
    this.enabled = readLocal(SOUND_KEY) === 'on'
    const stored = Number(readLocal(VOLUME_KEY) ?? '0.6')
    this.volume = clamp(Number.isFinite(stored) ? stored : 0.6, 0, 1)
    this.snapshot = { enabled: this.enabled, volume: this.volume }
    if (this.enabled) this.armUnlock()
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  getSnapshot = (): SoundPrefs => this.snapshot

  attach(store: SwarmStore, priority: number): () => void {
    if (this.enabled) this.ensureAudio()
    const source: Source = {
      store,
      priority,
      order: ++this.order,
      off: store.onSignal(signal => { this.consider(signal, source) }),
    }
    this.sources.add(source)
    return () => {
      source.off()
      this.sources.delete(source)
    }
  }

  silence() {
    this.muted++
    this.shapeAmbient()
    return () => { this.muted--; this.shapeAmbient() }
  }

  toggle(): void {
    this.setEnabled(!this.enabled)
  }

  setEnabled(next: boolean): void {
    if (this.enabled === next) return
    this.enabled = next
    writeLocal(SOUND_KEY, next ? 'on' : 'off')
    this.publish()
    if (next) {
      this.ensureAudio()
      void this.ctx?.resume?.().catch(() => {})
    } else {
      this.teardownAudio()
    }
  }

  setVolume(next: number): void {
    this.volume = clamp(next, 0, 1)
    writeLocal(VOLUME_KEY, String(this.volume))
    this.publish()
    if (this.master !== null && this.ctx !== null) {
      this.master.gain.setTargetAtTime(this.masterLevel(), this.ctx.currentTime, 0.04)
    }
  }

  private publish(): void {
    this.snapshot = { enabled: this.enabled, volume: this.volume }
    for (const listener of [...this.listeners]) listener()
  }

  private masterLevel(): number {
    return this.enabled ? this.volume * 0.55 : 0
  }

  private armUnlock(): void {
    if (typeof document === 'undefined') return
    const unlock = (): void => {
      document.removeEventListener('pointerdown', unlock, true)
      document.removeEventListener('keydown', unlock, true)
      if (!this.enabled) return
      if (this.ctx === null) this.ensureAudio()
      void this.ctx?.resume?.().catch(() => {})
    }
    document.addEventListener('pointerdown', unlock, true)
    document.addEventListener('keydown', unlock, true)
  }

  private ensureAudio(): void {
    if (this.ctx !== null || typeof window === 'undefined') return
    const Ctor = audioCtor()
    if (Ctor === null) return
    let ctx: AudioContext
    try {
      ctx = new Ctor()
    } catch {
      return
    }
    this.ctx = ctx
    const master = ctx.createGain()
    master.gain.value = this.masterLevel()
    master.connect(ctx.destination)
    this.master = master

    const ambientGain = ctx.createGain()
    ambientGain.gain.value = 0
    const lowpass = ctx.createBiquadFilter()
    lowpass.type = 'lowpass'
    lowpass.frequency.value = 240
    lowpass.Q.value = 0.7
    ambientGain.connect(master)
    lowpass.connect(ambientGain)
    const frequencies = [55, 82.5, 110.3]
    for (let i = 0; i < frequencies.length; i += 1) {
      const osc = ctx.createOscillator()
      osc.type = i === 1 ? 'triangle' : 'sine'
      osc.frequency.value = frequencies[i] as number
      const gain = ctx.createGain()
      gain.gain.value = i === 1 ? 0.18 : 0.28
      osc.connect(gain)
      gain.connect(lowpass)
      osc.start()
      this.ambientOsc.push(osc)
    }
    this.ambientGain = ambientGain
    this.ambientTimer = setInterval(() => { this.shapeAmbient() }, 500)
    this.shapeAmbient()
    if (this.enabled) this.armUnlock()
  }

  private teardownAudio(): void {
    if (this.ambientTimer !== null) {
      clearInterval(this.ambientTimer)
      this.ambientTimer = null
    }
    for (const osc of this.ambientOsc) {
      try {
        osc.stop()
      } catch {
        /* already stopped */
      }
    }
    this.ambientOsc = []
    this.ambientGain = null
    this.master = null
    const ctx = this.ctx
    this.ctx = null
    if (ctx !== null) void ctx.close().catch(() => {})
  }

  private activeSource(): Source | null {
    if (this.muted) return null
    let best: Source | null = null
    for (const source of this.sources) {
      if (best === null || source.priority > best.priority || (source.priority === best.priority && source.order > best.order)) {
        best = source
      }
    }
    return best
  }

  private shapeAmbient(): void {
    const ctx = this.ctx
    const gain = this.ambientGain
    if (ctx === null || gain === null || !this.enabled) return
    const source = this.activeSource()
    if (source === null) {
      gain.gain.setTargetAtTime(0, ctx.currentTime, 0.25)
      return
    }
    const now = Date.now()
    const snapshot = source.store.getSnapshot()
    const mood = source.store.liveMood(now)
    const active = snapshot.phase === 'working'
    const target = !active ? 0.008 : mood.frenzy ? 0.09 : 0.035 + mood.heat * 0.04
    gain.gain.setTargetAtTime(target, ctx.currentTime, 0.35)
  }

  private consider(signal: StoreSignal, source: Source): void {
    if (!this.enabled) return
    const best = this.activeSource()
    if (best === null || best.store !== source.store) return
    if (this.ctx === null) this.ensureAudio()
    const ctx = this.ctx
    if (ctx === null) return
    this.shapeAmbient()
    const now = Date.now()
    if (signal.type === 'ceremony') {
      this.playCeremony(signal.ceremony, ctx)
      return
    }
    if (signal.type === 'agent-arrived') {
      this.tone(ctx, 660, 0.09, 'triangle', 0.035, 0.06)
      return
    }
    const combo = source.store.liveMood(now).combo
    const event = signal.event
    switch (event.kind) {
      case 'tool-start': {
        if (now - this.lastTickAt < 38) return
        this.lastTickAt = now
        const base = 500 + Math.min(24, combo) * 26
        this.tone(ctx, base + ((event.seq * 37) % 80), 0.04, 'triangle', 0.045, 0.008)
        break
      }
      case 'tool-end': {
        if (event.ok === false) {
          this.slide(ctx, 190, 95, 0.22, 'square', 0.055)
        } else if (now - this.lastTickAt >= 38) {
          this.lastTickAt = now
          this.tone(ctx, 760 + Math.min(24, combo) * 16, 0.035, 'sine', 0.03, 0.005)
        }
        break
      }
      case 'assistant': {
        if (now - this.lastPingAt < 140) return
        this.lastPingAt = now
        this.tone(ctx, 1180, 0.12, 'sine', 0.028, 0.01)
        this.tone(ctx, 1570, 0.16, 'sine', 0.016, 0.045)
        break
      }
      case 'turn-end': {
        if (event.reason === 'error') this.slide(ctx, 210, 120, 0.24, 'sawtooth', 0.05)
        break
      }
      case 'team-mode': {
        if (event.enabled === true) this.playCeremony('expedition', ctx)
        break
      }
      default:
        break
    }
  }

  private playCeremony(kind: 'expedition' | 'victory' | 'task-complete' | 'milestone', ctx: AudioContext): void {
    if (kind === 'task-complete') {
      this.tone(ctx, 880, 0.18, 'sine', 0.045, 0.01)
      this.tone(ctx, 1318, 0.24, 'sine', 0.035, 0.085)
    } else if (kind === 'milestone') {
      ;[659, 784, 988, 1318].forEach((freq, i) => {
        this.tone(ctx, freq, 0.22, 'triangle', 0.045, i * 0.075)
      })
    } else if (kind === 'expedition') {
      ;[196, 294, 392, 587, 784].forEach((freq, i) => {
        this.tone(ctx, freq, 0.28, i % 2 === 0 ? 'sawtooth' : 'triangle', 0.04, i * 0.085)
      })
    } else {
      ;[392, 523, 659, 784, 1046, 1318].forEach((freq, i) => {
        this.tone(ctx, freq, i === 5 ? 0.7 : 0.3, 'triangle', 0.05, i * 0.11)
        this.tone(ctx, freq / 2, 0.25, 'sawtooth', 0.022, i * 0.11)
      })
    }
  }

  private tone(ctx: AudioContext, frequency: number, duration: number, type: OscillatorType, gainValue: number, delay = 0): void {
    const master = this.master
    if (master === null) return
    try {
      const start = ctx.currentTime + delay
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = type
      osc.frequency.value = frequency
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, gainValue), start + 0.012)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration)
      osc.connect(gain)
      gain.connect(master)
      osc.start(start)
      osc.stop(start + duration + 0.04)
    } catch {
      /* audio is enhancement only */
    }
  }

  private slide(ctx: AudioContext, from: number, to: number, duration: number, type: OscillatorType, gainValue: number): void {
    const master = this.master
    if (master === null) return
    try {
      const start = ctx.currentTime
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = type
      osc.frequency.setValueAtTime(from, start)
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), start + duration)
      gain.gain.setValueAtTime(gainValue, start)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration)
      osc.connect(gain)
      gain.connect(master)
      osc.start(start)
      osc.stop(start + duration + 0.03)
    } catch {
      /* audio is enhancement only */
    }
  }
}

export const soundHub = new SoundHub()
