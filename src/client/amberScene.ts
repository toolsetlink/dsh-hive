import {
  Color, ExtrudeGeometry, Group, Matrix4, Mesh, MeshPhongMaterial, Shape, TubeGeometry, LineCurve3, Vector3,
  type InstancedMesh, type PerspectiveCamera,
} from 'three'
import type { Flower } from './amber'
import { clamp } from './utils'

export type GardenObject = 'hive' | 'post' | number
export interface AmberScene {
  flowers: Flower[]
  letter: boolean
  greeting?: string
  seal?: number
  harvest?: number
  open: (object: GardenObject) => void
}

export interface Plot {
  plant: Group
  bloom: Group
  petals: InstancedMesh
  scale: number
}

interface Frame {
  camera: PerspectiveCamera
  width: number
  height: number
  time: number
  ms: number
  replay: boolean
  reduced: boolean
  sprinkle: (x: number, y: number, z: number, radius: number) => void
}

function heartShape() {
  const heart = new Shape()
  heart.moveTo(0, -0.44)
  heart.bezierCurveTo(-0.85, 0.16, -0.32, 0.69, 0, 0.3)
  heart.bezierCurveTo(0.32, 0.69, 0.85, 0.16, 0, -0.44)
  return new ExtrudeGeometry(heart, { depth: 0.13, bevelSize: 0.048, bevelThickness: 0.065, bevelSegments: 4 })
}

function makeLetter(heart: Mesh) {
  const letter = new Group()
  const paper = new Shape()
  paper.moveTo(-0.36, -0.22)
  paper.lineTo(0.36, -0.22)
  paper.lineTo(0.36, 0.22)
  paper.lineTo(-0.36, 0.22)
  paper.closePath()
  const card = new Mesh(new ExtrudeGeometry(paper, {
    depth: 0.07, bevelThickness: 0.034, bevelSize: 0.042, bevelSegments: 4,
  }), new MeshPhongMaterial({ color: 0xfff8dc }))
  card.castShadow = true
  letter.add(card)
  for (const sign of [-1, 1]) {
    const fold = new LineCurve3(new Vector3(0, -0.035, 0.105), new Vector3(0.36 * sign, 0.205, 0.105))
    letter.add(new Mesh(new TubeGeometry(fold, 1, 0.013, 6), new MeshPhongMaterial({ color: 0xe69f64 })))
  }
  const stamp = heart.clone()
  stamp.scale.setScalar(0.235)
  stamp.position.set(0, -0.008, 0.113)
  letter.add(stamp)
  letter.rotation.set(-0.35, 0.1, -0.12)
  return letter
}

const readColors = [0xfffaf1, 0xffd1df, 0xe6d8ff, 0xfff6cf, 0xfffdf4, 0xffdfda]

// Attach small reactions to the original island. All positions, including the
// keyboard targets, share the garden's camera and follow it when the user orbits.
export function bringGardenToLife(world: Group, plots: Plot[], house: Group, jar: Group, spots: HTMLElement) {
  const heart = new Mesh(heartShape(), new MeshPhongMaterial({ color: 0xf75665, shininess: 50 }))
  const letter = makeLetter(heart)
  world.add(heart, letter)
  const point = new Vector3()
  const color = new Color()
  const bases = plots.map(p => p.bloom.rotation.z)
  const shades: number[] = []
  const petalsAtRest = Array.from({ length: 8 }, (_, i) => {
    const pose = new Matrix4()
    plots[0].petals.getMatrixAt(i, pose)
    const a = i * Math.PI / 4
    return { pose, axis: new Vector3(Math.cos(a), -Math.sin(a), 0) }
  })
  const tilt = new Matrix4()
  const lifted: number[] = []
  let friend = '', started = -2000
  let tapped: GardenObject | undefined
  function greeting(time: number) { return time - started < 1350 }

  function update(state: AmberScene, frame: Frame) {
    const { width, height, camera, time, ms, reduced, replay, sprinkle } = frame
    const t = reduced ? 0 : ms / 1000
    function target(i: number, x: number, y: number, z: number, size: number) {
      const button = spots.children[i] as HTMLButtonElement | undefined
      if (!button) return
      point.set(x, y, z).applyMatrix4(world.matrixWorld).project(camera)
      const diameter = Math.max(Math.min(24, width * 0.08), size * Math.min(height, width * 0.6))
      button.style.transform = `translate(${(1 + point.x) * width / 2}px,${(1 - point.y) * height / 2}px) translate(-50%,-50%)`
      button.style.width = button.style.height = diameter + 'px'
      button.style.zIndex = String(Math.round((1 - point.z) * 100000))
      button.style.visibility = point.z < 1 ? 'visible' : 'hidden'
    }

    heart.visible = false
    const touch = reduced ? 2 : (time - started) / 1350
    const sealAge = tapped === 'hive' ? touch : state.seal === undefined || reduced ? 2 : (ms - state.seal) / 1550
    const seal = sealAge >= 0 && sealAge < 1 ? Math.sin(sealAge * Math.PI) : 0
    house.scale.set(1 + seal * 0.055, 1 - seal * 0.085, 1 + seal * 0.055)
    if (seal) {
      for (let i = 0; i < 12; i++) {
        const a = Math.PI * (i / 6 + sealAge * 0.55)
        const r = 1.22 * (1 - sealAge * 0.42)
        sprinkle(Math.cos(a) * r, 0.73 + 1.65 * sealAge + (i % 3) * 0.13, Math.sin(a) * r, 0.088 * seal)
      }
    }
    target(0, 0, 1.23, 0, 0.25)
    const age = state.harvest === undefined || reduced ? 2 : (ms - state.harvest) / 1250
    const hop = age >= 0 && age < 1 ? Math.sin(Math.PI * age) : 0
    jar.rotation.z = 0.28 * Math.sin(age * 4 * Math.PI) * hop
    jar.position.y = 0.43 + hop * 0.21
    letter.visible = state.letter
    if (letter.visible) {
      const lift = tapped === 'post' && touch < 1 ? Math.sin(Math.PI * touch) : 0
      letter.position.set(0, 0.75 + 0.045 * Math.sin(t * 2) + 0.18 * hop + 0.23 * lift, 2.02)
      letter.rotation.z = -0.11 + 0.055 * Math.sin(t * 1.6) + 0.2 * lift
      letter.rotation.y = 0.1 + 0.4 * lift * Math.sin(2 * Math.PI * touch)
      letter.scale.setScalar(1 + 0.18 * lift)
      target(1, letter.position.x, letter.position.y, letter.position.z, 0.135)
    }

    for (const [i, { plant, bloom, petals, scale }] of plots.entries()) {
      const f = state.flowers[i]
      const visits = f ? f.reads + f.writes : 0
      const shade = !visits ? 0xfaf8f1 : f.writes ? 0xff9877 : readColors[i]
      if (shades[i] !== shade) {
        shades[i] = shade
        for (let j = 0; j < 8; j++) petals.setColorAt(j, color.setHex(shade))
        petals.instanceColor!.needsUpdate = true
      }
      const u = tapped === i ? touch : f && !reduced ? (ms - (replay ? f.at : f.lastAt)) / 1350 : 2
      const pulse = u >= 0 && u < 1 && (tapped === i || f?.result === 'success') ? Math.sin(Math.PI * u) : 0
      // Curl each petal around its own base, then let it spring open.
      const bud = f?.result === 'pending' && !visits
      const lift = bud ? 0.94 : pulse * Math.sin(2 * Math.PI * u)
      if (lifted[i] !== lift) {
        lifted[i] = lift
        petalsAtRest.forEach(({ pose, axis }, j) => {
          petals.setMatrixAt(j, tilt.makeRotationAxis(axis, lift).multiply(pose))
        })
        petals.instanceMatrix.needsUpdate = true
      }
      const growth = Math.min(0.24, 0.07 * Math.sqrt(visits))
      const size = scale * (1 + growth)
      plant.scale.setScalar(size)
      plant.rotation.z = reduced ? 0 : Math.sin(t * 1.65 + i * 1.6) * 0.064
      bloom.rotation.z = bases[i] + 0.4 * pulse + 0.06 * plant.rotation.z
      bloom.scale.setScalar(bud ? 0.75 : 1 + pulse * 0.23)
      const { x, y, z } = plant.position
      if (f) target(i + 2, x - Math.sin(plant.rotation.z) * 0.75 * size, y + 0.75 * size, z, 0.114 * size)
      if (pulse) {
        for (let j = 0; j < 8; j++) {
          const a = j * Math.PI / 4
          sprinkle(x + Math.cos(a) * u * 0.66, y + 0.75 * size + u * (1.92 - u * 1.22 + j * 0.055),
            z + Math.sin(a) * u * 0.66, 0.067 * pulse)
        }
      }
    }
    if (!greeting(time)) { friend = ''; tapped = undefined }
  }

  function bee(id: string, body: Group, eyes: Group, wings: Group[], index: number, ms: number, time: number, angle: number) {
    const blink = ((ms + index * 1223) % 4700) / 160
    eyes.scale.y = blink <= 1 ? 1 - Math.sin(blink * Math.PI) * 0.9 : 1
    if (friend !== id || !greeting(time)) return
    const u = clamp((time - started) / 1350, 0, 1)
    const turn = Math.sin(u * Math.PI)
    const yaw = body.rotation.y + angle
    body.rotation.y -= Math.atan2(Math.sin(yaw), Math.cos(yaw)) * turn
    body.rotation.z += 0.26 * Math.sin(2 * Math.PI * u) * turn
    body.position.y += 0.14 * turn
    wings[0].rotation.z -= 0.26 * turn * Math.sin(42 * u)
    wings[1].rotation.z += 0.26 * turn * Math.sin(42 * u)
    heart.visible = true
    heart.position.copy(body.position)
    heart.position.x += 0.88 * body.scale.x * Math.cos(angle)
    heart.position.z += 0.88 * body.scale.x * Math.sin(angle)
    heart.position.y += (0.62 + u * 0.86) * body.scale.x
    heart.rotation.set(-0.27, -angle, -0.16 + 0.09 * Math.sin(u * Math.PI * 3), 'YXZ')
    heart.scale.setScalar(turn * 0.4 * body.scale.x)
  }

  return {
    update, bee, greeting,
    greet(id: string) { friend = id; tapped = undefined; started = performance.now() },
    tap(spot: GardenObject) { friend = ''; tapped = spot; started = performance.now() },
    destroy() {
      letter.traverse(node => {
        if (node instanceof Mesh) { node.geometry.dispose(); node.material.dispose() }
      })
    },
  }
}
