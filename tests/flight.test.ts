import { describe, expect, it } from 'vitest'
import { flightOf, flightPoint, flightPose, gardenAgents, GARDEN_LIMIT, swarmPoses } from '../src/client/flight'
import { buildFamily, STALL_MS } from '../src/client/model'

const queen = {
  ...buildFamily({}, 'lead', key => key).agents[0],
  running: true, departure: 0, lastAt: 0,
}

describe('3D flight', () => {
  it('sweeps both sides of the skep, changes altitude and heads along the path', () => {
    for (const index of [0, 1, 2, 3]) {
      const agent = { ...queen, isLead: index === 0, id: 'bee-' + index }
      const flight = flightOf(agent, index, 4, 0)
      const points = Array.from({ length: 161 }, (_, i) => flightPose(flight, 1500 + i * 75))
      for (const axis of ['x', 'z'] as const) {
        expect(Math.max(...points.map(p => p[axis]))).toBeGreaterThan(2)
        expect(Math.min(...points.map(p => p[axis]))).toBeLessThan(-2)
      }
      const heights = points.map(p => p.y)
      expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(0.7)
      const forward = points[65]
      const dx = points[66].x - points[64].x
      const dz = points[66].z - points[64].z
      expect(dx * Math.sin(forward.yaw) + dz * Math.cos(forward.yaw)).toBeGreaterThan(0)
    }
  })

  it('takes off and returns smoothly with the same pose on a rewind', () => {
    const turn = { kind: 'turn-end' as const, seq: 3, at: 5500, time: 65110 }
    const working = flightOf(queen, 0, 1, 1)
    const resting = flightOf({ ...queen, running: false, recent: [turn] }, 0, 1, 65110)
    expect(flightPoint(working, 0).amount).toBe(0)
    expect(flightPoint(working, 5500)).toEqual(flightPoint(resting, 5500))
    const halfway = flightPose(resting, 6200)
    expect(halfway.amount).toBeGreaterThan(0)
    expect(halfway.amount).toBeLessThan(1)
    expect(flightPoint(resting, 7500)).toMatchObject({ x: resting.x, z: resting.z, amount: 0 })
    expect(flightPose(resting, 6200)).toEqual(halfway)
  })

  it('flies clear of the skep and does not teleport on a second delivery', () => {
    const first = { kind: 'assistant' as const, seq: 2, time: 4011, outTokens: 10 }
    const second = { kind: 'tool-end' as const, seq: 3, time: 4599, ok: true }
    const before = flightOf({ ...queen, recent: [first] }, 0, 1, 4400)
    const after = flightOf({ ...queen, recent: [first, second] }, 0, 1, 4600)
    expect(flightPoint(before, second.time)).toEqual(flightPoint(after, second.time))
    for (let ms = 0; ms < 12000; ms += 40) {
      const p = flightPoint(after, ms)
      if (Math.hypot(p.x, p.z) < 0.8) expect(p.y).toBeGreaterThan(2.9)
    }
  })

  it('separates crossing flight paths even in a full garden', () => {
    const flights = Array.from({ length: 12 }, (_, i) => flightOf({
      ...queen, id: i ? 'bee-' + i : 'lead', isLead: i === 0, departure: i * 400,
    }, i, 12, 0))
    let closest = Infinity
    for (let ms = 0; ms < 60000; ms += 32) {
      const poses = swarmPoses(flights, ms)
      poses.forEach((a, i) => {
        for (let j = 0; j < i; j++) {
          const b = poses[j]
          const separation = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
          closest = Math.min(closest, separation / (a.size + b.size))
        }
      })
    }
    expect(closest).toBeGreaterThan(0.75)
  })

  it('respects reduced motion, stalled work and the stage limit without hiding active workers behind idle ones', () => {
    const flight = flightOf(queen, 0, 1, 1)
    expect(flightPose(flight, 1000, true)).toEqual(flightPose(flight, 7500, true))
    expect(flightPoint(flightOf(queen, 0, 1, STALL_MS + 1), 55000).amount).toBe(0)
    const agents = [queen, ...Array.from({ length: 20 }, (_, i) => ({
      ...queen, id: 'bee-' + i, isLead: false, running: i === 19,
    }))]
    const stage = gardenAgents(agents)
    expect(stage).toHaveLength(GARDEN_LIMIT)
    expect(stage[0]).toBe(queen)
    expect(stage[1].id).toBe('bee-19')
    expect(agents).toHaveLength(21)
  })
})
