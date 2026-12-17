import { isStalled, type HiveAgentView } from './model'
import { clamp, shortHash } from './utils'

export const GARDEN_LIMIT = 12
const tau = 2 * Math.PI
const homeAngles = [0, Math.PI + 0.21, -0.21, Math.PI - 0.77, 0.77]

function smooth(x: number) {
  const t = clamp(x, 0, 1)
  return t * t * (3 - 2 * t)
}

export function gardenAgents(agents: HiveAgentView[]) {
  if (agents.length <= GARDEN_LIMIT) return agents
  const working = agents.filter(a => a.isLead || a.running)
  const resting = agents.filter(a => !a.isLead && !a.running)
  return [...working, ...resting].slice(0, GARDEN_LIMIT)
}

export function flightOf(agent: HiveAgentView, index: number, count: number, sourceTime: number) {
  const lead = agent.isLead
  const crowded = count > 5
  const seed = shortHash(agent.id) % 1000 / 1000
  const home = crowded ? tau * (index - 1) / (count - 1) : homeAngles[index]
  const radius = lead ? 0 : crowded ? 3.46 : index > 2 ? 3.67 : 3.36
  let departure = agent.departure ?? agent.firstAt ?? agent.updatedAt
  let returnAt: number | undefined
  const deliveries = []
  for (const event of agent.recent) {
    const at = event.at ?? event.time
    if (event.kind === 'turn-start') departure = at
    if (event.kind === 'turn-end') returnAt = at
    if ((event.kind === 'assistant' && event.outTokens) || (event.kind === 'tool-end' && event.ok)) deliveries.push(at)
  }
  return {
    active: agent.running && !isStalled(agent, sourceTime),
    lead, seed, index, departure, returnAt, deliveries: deliveries.slice(-4), home,
    x: radius * Math.cos(home),
    y: lead ? 3.22 : crowded ? 2.12 + (index % 2) * 0.49 : index > 2 ? 1.64 : 2.55,
    z: lead ? 0.13 : radius * 0.83 * Math.sin(home),
    size: lead ? (count === 1 ? 1.07 : crowded ? 0.71 : 0.91) : crowded ? 0.42 : 0.61,
  }
}

type Flight = ReturnType<typeof flightOf>

// Workers enter an orbit at staggered angles. The queen crosses above them
// in the opposite direction. Time is shared so a new worker never resets a lap.
export function flightPoint(f: Flight, ms: number, reduced = false) {
  const landing = f.returnAt === undefined ? 0 : 1 - smooth((ms - f.returnAt) / 1550)
  const amount = reduced ? 0 : smooth((ms - f.departure) / 1460) * (f.active ? 1 : landing)
  const t = reduced ? 0 : ms / 1000
  const hover = 0.052 * Math.sin(t * 1.63 + f.index * 1.76)
  if (amount === 0) return { x: f.x, y: f.y + hover, z: f.z, amount }

  const phase = t * (f.lead ? -0.67 : 0.77) + (f.lead ? 0.48 : f.index * 2.4)
  const drift = t * 1.05 + f.seed * tau
  const angle = phase + 0.22 * Math.sin(2 * phase + f.seed) + 0.18 * Math.sin(drift)
  let dip = 0
  for (const at of f.deliveries) {
    const u = (ms - at) / 1720
    if (u > 0 && u < 1) dip = Math.max(dip, Math.sin(Math.PI * u) ** 2)
  }
  // Bank toward the entrance on a delivery. Pass low over the daisies and
  // climb clear of the skep on the way home, even when a turn ends mid-lap.
  const radius = 3.32 + 0.54 * Math.cos(drift) + 0.32 * Math.sin(3 * phase) - 1.26 * dip
  const x = f.x * (1 - amount) + Math.cos(angle) * radius * 1.12 * amount
  const z = f.z * (1 - amount) + Math.sin(angle) * radius * 0.84 * amount
  const altitude = (f.lead ? 3.12 : 2.22) + 0.32 * Math.sin(drift * 1.6)
    + 0.24 * Math.sin(2 * angle) - 0.36 * Math.sin(angle) - 0.22 * dip
  const clearance = 3.03 + 0.25 * f.size - 1.8 * smooth((Math.hypot(x, z) - 0.44) / 1.5)
  const y = Math.max(clearance, f.y * (1 - amount) + altitude * amount) + hover
  return { x, y, z, amount }
}

export function flightPose(f: Flight, ms: number, reduced = false) {
  const p = flightPoint(f, ms, reduced)
  const ahead = flightPoint(f, ms + 60, reduced)
  const behind = flightPoint(f, ms - 60, reduced)
  const dx = ahead.x - behind.x
  const dz = ahead.z - behind.z
  const heading = Math.atan2(dx, dz)
  const idle = f.lead ? -0.56 : -0.8 * Math.cos(f.home)
  const steer = smooth(p.amount) * smooth(Math.hypot(dx, dz) * 10)
  const yaw = Math.atan2(Math.sin(idle) * (1 - steer) + Math.sin(heading) * steer,
    Math.cos(idle) * (1 - steer) + Math.cos(heading) * steer)
  const t = reduced ? 0 : ms / 1000
  return {
    ...p, yaw,
    pitch: -0.21 + p.amount * (0.25 - clamp((ahead.y - behind.y) * 2, -0.3, 0.3)),
    roll: 0.06 * Math.sin(t + f.index) + p.amount * (f.lead ? -1 : 1) * (0.24 + 0.11 * Math.sin(3 * t + f.index)),
    flap: reduced ? 0 : 0.055 * Math.sin(t * 3 + f.index) + 0.55 * p.amount * Math.sin(t * 41 + f.index),
  }
}

// Resolve close passes in world space. A stationary bee holds its perch.
// Recompute from the clock, so a backwards seek gives the same formation.
export function swarmPoses(flights: Flight[], ms: number, reduced = false) {
  const poses = flights.map(f => {
    const pose = flightPose(f, ms, reduced)
    return { ...pose, size: f.size * (1 - 0.19 * pose.amount), original: pose }
  })
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 1; i < poses.length; i++) {
      const a = poses[i]
      for (let j = 0; j < i; j++) {
        const b = poses[j]
        const motion = a.amount + b.amount
        if (!motion) continue
        const dx = a.x - b.x
        const dy = a.y - b.y
        const dz = a.z - b.z
        const distance = Math.hypot(dx, dy, dz)
        const gap = (a.size + b.size) * 0.86 - distance
        if (gap <= 0) continue
        const push = gap / (Math.max(0.01, distance) * Math.max(motion, 0.3))
        a.x += dx * push * a.amount
        a.y += dy * push * a.amount
        a.z += dz * push * a.amount
        b.x -= dx * push * b.amount
        b.y -= dy * push * b.amount
        b.z -= dz * push * b.amount
      }
    }
  }
  return poses
}
