import {
  CanvasTexture, CatmullRomCurve3, CircleGeometry, ConeGeometry, CylinderGeometry, DirectionalLight,
  ExtrudeGeometry, Group, HemisphereLight, Mesh, MeshBasicMaterial, MeshPhongMaterial,
  PerspectiveCamera, PCFShadowMap, TorusGeometry, InstancedMesh, Matrix4, Scene, Shape, SphereGeometry, TubeGeometry, Vector3, WebGLRenderer,
  type BufferGeometry, type Material,
} from 'three'
import { flightOf, flightPoint, gardenAgents, GARDEN_LIMIT, swarmPoses } from './flight'
import { jarStateOf, type SwarmSnapshot } from './model'
import { positionAt, type PlaybackClock } from './replay'
import { clamp } from './utils'
import { bringGardenToLife, type AmberScene, type GardenObject, type Plot } from './amberScene'

const tau = Math.PI * 2

// A rounded hexagon extruded upward, with a small rolled edge on both faces.
function waxCell() {
  const shape = new Shape()
  const corners = Array.from({ length: 6 }, (_, i) =>
    new Vector3(Math.sin(i * tau / 6), Math.cos(i * tau / 6), 0).multiplyScalar(0.58))
  for (const [i, p] of corners.entries()) {
    const a = p.clone().lerp(corners[(i + 5) % 6], 0.19)
    const b = p.clone().lerp(corners[(i + 1) % 6], 0.19)
    if (!i) shape.moveTo(a.x, a.y)
    else shape.lineTo(a.x, a.y)
    shape.quadraticCurveTo(p.x, p.y, b.x, b.y)
  }
  shape.closePath()
  return new ExtrudeGeometry(shape, {
    depth: 0.42, bevelSize: 0.052, bevelThickness: 0.065, bevelSegments: 5, curveSegments: 5,
  }).rotateX(-Math.PI / 2)
}

function shadowMap() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const ctx = canvas.getContext('2d')!
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  gradient.addColorStop(0, '#fff')
  gradient.addColorStop(0.45, '#ffffff85')
  gradient.addColorStop(1, '#ffffff00')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 128, 128)
  return new CanvasTexture(canvas)
}

function gardenModels(lively: boolean) {
  const sphere = new SphereGeometry(1, 32, 20)
  const detail = new SphereGeometry(1, 16, 10)
  const batches: InstancedMesh[] = []
  const cell = waxCell()
  const disk = new CircleGeometry(1, 48).rotateX(-Math.PI / 2)
  const shadow = shadowMap()
  const shade = new MeshBasicMaterial({ color: 0x944618, map: shadow, transparent: true, opacity: 0.32, depthWrite: false })
  const paints = new Map<number, MeshPhongMaterial>()
  const geometries = new Set<BufferGeometry>([sphere, detail, cell, disk])
  function paint(color: number) {
    if (!paints.has(color)) paints.set(color, new MeshPhongMaterial({ color, specular: 0x292322, shininess: 42 }))
    return paints.get(color)!
  }
  // Bake the stationary parts of a model once. The wings stay separate
  // so they can beat independently of the body.
  function batch(root: Group) {
    root.updateMatrixWorld(true)
    for (const geometry of [sphere, detail, cell]) {
      const parts: Mesh<BufferGeometry, MeshPhongMaterial>[] = []
      root.traverse(node => {
        if (node instanceof Mesh && node.geometry === geometry && !(node instanceof InstancedMesh)) parts.push(node)
      })
      if (!parts.length) continue
      const group = new InstancedMesh(geometry, paint(0xffffff), parts.length)
      group.receiveShadow = group.castShadow = true
      parts.forEach((mesh, i) => {
        group.setMatrixAt(i, mesh.matrixWorld)
        group.setColorAt(i, mesh.material.color)
        mesh.removeFromParent()
      })
      root.add(group)
      batches.push(group)
    }
  }
  function part(parent: Group, geometry: BufferGeometry, color: number | Material, x: number, y: number, z: number) {
    const mesh = new Mesh(geometry, typeof color === 'number' ? paint(color) : color)
    geometries.add(geometry)
    mesh.position.set(x, y, z)
    mesh.castShadow = mesh.receiveShadow = geometry !== disk
    parent.add(mesh)
    return mesh
  }
  function oval(parent: Group, color: number, x: number, y: number, z: number, w: number, h = w, d = w) {
    const mesh = part(parent, Math.max(w, h, d) < 0.22 ? detail : sphere, color, x, y, z)
    mesh.scale.set(w, h, d)
    return mesh
  }
  function blob(parent: Group, x: number, y: number, z: number, size: number) {
    const mesh = part(parent, disk, shade, x, y, z)
    mesh.scale.set(size, 1, size)
    return mesh
  }
  const gold = 0xffae0b
  const lemon = 0xffcb22
  const cocoa = 0x392531
  const white = 0xfaf8f1
  const antenna = new TubeGeometry(new CatmullRomCurve3([
    new Vector3(0, 0, 0), new Vector3(0.07, 0.2, 0), new Vector3(0.23, 0.29, 0.025),
  ]), 10, 0.022, 8)
  const smile = new TubeGeometry(new CatmullRomCurve3([
    new Vector3(-0.09, 0, 0), new Vector3(0, -0.05, 0), new Vector3(0.09, 0, 0),
  ]), 12, 0.018, 8)
  geometries.add(antenna).add(smile)

  function bee(lead: boolean) {
    const body = new Group()
    const eyes = lively ? new Group() : body
    const wings = []
    oval(body, lemon, 0, 0, 0.34, 0.67, 0.62, 0.6)
    oval(body, cocoa, 0, -0.035, -0.12, 0.652, 0.603, 0.44)
    oval(body, gold, 0, -0.05, -0.38, 0.595, 0.55, 0.42)
    oval(body, cocoa, 0, -0.055, -0.61, 0.5, 0.46, 0.35)
    oval(body, gold, 0, -0.06, -0.78, 0.35, 0.33, 0.27)
    part(body, smile, cocoa, 0, -0.106, 0.925)
    for (const s of [-1, 1]) {
      oval(eyes, 0x2a1921, s * 0.269, 0.044, 0.884, 0.065, 0.096, 0.054)
      oval(eyes, white, s * 0.269 - 0.012, 0.079, 0.934, 0.018)
      oval(body, 0xff8751, s * 0.395, -0.084, 0.818, 0.093, 0.049, 0.023).rotation.y = s * 0.58
      part(body, antenna, cocoa, s * 0.3, 0.474, 0.47).scale.x = s
      oval(body, cocoa, s * 0.53, 0.764, 0.495, 0.064)
      for (let i = 0; i < 3; i++) {
        oval(body, cocoa, s * 0.28, -0.56 + i * 0.03, 0.34 - i * 0.35, 0.094, 0.14, 0.099).rotation.z = s * 0.38
      }
      const wing = new Group()
      wings.push(wing)
      oval(wing, 0xd4f1ff, s * 0.53, 0.62, -0.24, 0.29, 0.64, 0.132).rotation.z = -s * 0.83
      oval(wing, 0xf0fbff, s * 0.6, 0.42, -0.45, 0.22, 0.5, 0.125).rotation.z = -s * 1.22
    }
    if (lead) {
      const crown = new Group()
      crown.position.set(0, 0.59, 0.315)
      crown.rotation.z = -0.11
      body.add(crown)
      part(crown, new CylinderGeometry(0.266, 0.215, 0.16, 32), 0xff9312, 0, 0.065, 0)
      for (let i = 0; i < 5; i++) {
        const a = i * tau / 5
        const tip = part(crown, new ConeGeometry(0.152, 0.245, 5), gold, 0.175 * Math.sin(a), 0.193, 0.175 * Math.cos(a))
        tip.rotation.set(0.46 * Math.cos(a), 0, -0.46 * Math.sin(a))
        oval(crown, lemon, 0.235 * Math.sin(a), 0.31, 0.235 * Math.cos(a), 0.041)
      }
      oval(crown, 0xf35435, 0, 0.102, 0.258, 0.055)
    }
    batch(body)
    body.add(...wings)
    if (lively) { batch(eyes); body.add(eyes) }
    return { body, wings, eyes }
  }

  function skep(world: Group) {
    const hive = new Group()
    hive.rotation.y = -0.22
    hive.position.y = 0.6
    world.add(hive)
    blob(hive, 0, 0.02, 0, 1.53)
    for (let i = 0; i < 6; i++) {
      const r = 0.98 - 0.027 * i * i
      oval(hive, [0xe27b17, 0xf39718, 0xffaa14, 0xffb821, 0xffc333, 0xffca43][i], 0, 0.22 + 0.237 * i, 0, r, 0.28, r)
    }
    const arch = new TorusGeometry(0.278, 0.064, 14, 48, Math.PI)
    part(hive, arch, 0xffbd38, 0, 0.46, 0.944)
    for (const sign of [-1, 1]) oval(hive, 0xffb727, 0.277 * sign, 0.36, 0.952, 0.065, 0.175, 0.067)
    oval(hive, 0x592c1b, 0, 0.39, 0.963, 0.227, 0.303, 0.045)
    oval(hive, 0xad5d26, 0, 0.174, 1.03, 0.43, 0.074, 0.27)
    oval(hive, 0x814121, 0, 0.393, 0.99, 0.145, 0.17, 0.013)
    const handle = new TorusGeometry(0.155, 0.046, 10, 28, Math.PI)
    part(hive, handle, 0xc37927, 0, 1.58, 0)
  }

  function honeyJar(world: Group) {
    const jar = new Group()
    jar.position.set(1.15, 0.43, 2)
    jar.rotation.y = -0.3
    world.add(jar)
    blob(jar, 0, 0, 0, 0.53)
    oval(jar, 0xe97a09, 0, 0.24, 0, 0.29, 0.29, 0.29)
    part(jar, new CylinderGeometry(0.27, 0.24, 0.13, 24), 0xffac0b, 0, 0.41, 0)
    oval(jar, 0xfff0bc, 0, 0.485, 0, 0.31, 0.065, 0.31)
    part(jar, new CylinderGeometry(0.25, 0.25, 0.11, 24), 0xd64d28, 0, 0.54, 0)
    oval(jar, 0xfff4cd, 0, 0.245, 0.274, 0.15, 0.135, 0.026)
    oval(jar, 0xff9f09, 0, 0.24, 0.302, 0.055, 0.074, 0.012)
    return jar
  }

  function island(world: Group) {
    const plots: Plot[] = []
    const house = lively ? new Group() : world
    skep(house)
    if (lively) { batch(house); world.add(house) }
    blob(world, 0.19, -0.13, 0.15, 3.92)
    blob(world, 0, -0.12, 0, 3.1)
    for (let row = -2; row <= 2; row++) {
      for (let col = -2; col <= 2; col++) {
        const ring = Math.max(Math.abs(col), Math.abs(row), Math.abs(col + row))
        if (ring > 2) continue
        const x = (col + row / 2) * 1.153
        const z = row * 0.999
        const honey = ring === 0 || (col * 2 + row + 6) % 4 === 1 || (row === 0 && col === -1)
        const height = ring === 0 ? 1.14 : ring === 1 ? 1.26 : honey ? 1.12 : 0.84
        part(world, cell, honey ? gold : white, x, 0, z).scale.y = height
        const y = height * 0.485
        if (honey) {
          const cap = part(world, cell, lemon, x, y, z)
          cap.scale.set(0.8, 0.13, 0.8)
        }
      }
    }
    function flower(x: number, y: number, z: number, scale: number) {
      const plant = new Group()
      blob(plant, 0, 0.01, 0, 0.62)
      for (let i = 0; i < 5; i++) {
        const a = i * tau / 5
        const leaf = oval(plant, i % 2 ? 0x80c884 : 0xa5d867, Math.sin(a) * 0.27, 0.19, Math.cos(a) * 0.27, 0.14, 0.12, 0.36)
        leaf.rotation.order = 'YXZ'
        leaf.rotation.set(-0.45 - (i % 3) * 0.21, a, 0)
      }
      oval(plant, 0x75b16d, 0, 0.36, 0, 0.036, 0.37, 0.036)
      const bloom = new Group()
      for (let i = 0; i < 8; i++) {
        const a = i * tau / 8
        oval(bloom, white, Math.sin(a) * 0.2, Math.cos(a) * 0.2, 0, 0.098, 0.177, 0.095).rotation.z = -a
      }
      oval(bloom, lemon, 0, 0, 0.074, 0.146, 0.146, 0.12)
      // In Amber the daisies sway independently. Batch each in its own local space.
      if (lively) {
        batch(plant)
        batch(bloom)
        plots.push({ plant, bloom, petals: bloom.children[0] as InstancedMesh, scale })
      }
      plant.add(bloom)
      bloom.position.y = 0.75
      bloom.rotation.set(-0.56, -x * 0.19, 0.24)
      plant.position.set(x, y, z)
      plant.scale.setScalar(scale)
      world.add(plant)
    }
    flower(-2.31, 0.41, 0, 1.13)
    flower(1.73, 0.6, -1, 1.15)
    flower(2.31, 0.41, 0, 0.79)
    flower(-1.15, 0.41, 2, 0.58)
    flower(-1.87, 0.41, -1.02, 0.72)
    flower(1.76, 0.42, 0.99, 0.66)
    for (const [x, z, r] of [[-1.6, 1, 0.18], [-1.12, -1.99, 0.24]]) {
      blob(world, x, 0.414, z, r * 1.8)
      oval(world, gold, x, 0.41 + r * 0.72, z, r)
    }
    return { plots, house }
  }
  return {
    bee, island, honeyJar, blob, batch,
    pollen: () => {
      const grains = new InstancedMesh(new SphereGeometry(1, 8, 6), paint(0xffaf14), GARDEN_LIMIT * 22 + (lively ? 60 : 0))
      geometries.add(grains.geometry)
      grains.frustumCulled = false
      return grains
    },
    dispose() {
      for (const group of batches) group.dispose()
      for (const geometry of geometries) geometry.dispose()
      for (const material of paints.values()) material.dispose()
      shade.dispose()
      shadow.dispose()
    },
  }
}

export interface GardenFrame {
  snapshot: SwarmSnapshot
  clock: PlaybackClock | null
  amber?: AmberScene
}

export function mountGarden(canvas: HTMLCanvasElement, labels: HTMLElement, compact: boolean, spots: HTMLElement | null) {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFShadowMap
  const scene = new Scene()
  const camera = new PerspectiveCamera(28, 1, 0.1, 60)
  const world = new Group()
  const sun = new DirectionalLight(0xfff3df, 1.86)
  sun.position.set(-4, 8, 4)
  sun.castShadow = true
  sun.shadow.mapSize.set(compact ? 512 : 1024, compact ? 512 : 1024)
  sun.shadow.normalBias = 0.025
  sun.shadow.radius = 4
  const rim = new DirectionalLight(0xffedd5, 1.25)
  rim.position.set(2, 4, -4)
  scene.add(world, sun, rim, new HemisphereLight(0xfffaff, 0xffd2b9, 1.84))
  const models = gardenModels(!!spots)
  const { plots, house } = models.island(world)
  models.batch(world)
  const jar = models.honeyJar(world)
  const extras = spots && bringGardenToLife(world, plots, house, jar, spots)
  const pollen = models.pollen()
  world.add(pollen)
  const matrix = new Matrix4()
  const actors: (ReturnType<typeof models.bee> & { shade: Mesh })[] = []
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  let angle = 0
  let elevation = 0.34
  let width = 0
  let height = 0
  let visible = false
  let frame = 0
  let timer = 0
  let current: GardenFrame | undefined
  const point = new Vector3()
  function draw(time: number) {
    if (!current || !width || !height || !visible) return
    const { snapshot, clock, amber } = current
    const ms = clock ? positionAt(clock, time) : Date.now()
    const sourceTime = clock ? snapshot.lastAt ?? 0 : ms
    jar.visible = jarStateOf(snapshot.totals.outTokens).jars > 0
    const agents = gardenAgents(snapshot.agents)
    const busy = agents.some(a => a.running)
    const span = Math.max(6.9 + Math.max(0, elevation - 0.34) * 3.8, 11.6 * height / width)
    const distance = 12.8
    camera.fov = Math.atan(span / (distance * 2)) * 360 / Math.PI
    camera.aspect = width / height
    camera.position.set(0, 1.83 + distance * Math.sin(elevation), distance * Math.cos(elevation))
    camera.lookAt(0, 1.83, 0)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    world.rotation.y = angle
    world.updateWorldMatrix(false, false)
    for (let i = agents.length; i < actors.length; i++) {
      actors[i].body.visible = actors[i].shade.visible = false
    }
    let grains = 0
    const sprinkle = (x: number, y: number, z: number, r: number) => {
      pollen.setMatrixAt(grains++, matrix.makeScale(r, r, r).setPosition(x, y, z))
    }
    if (extras && amber) extras.update(amber, { camera, width, height, time, ms, replay: !!clock, reduced: motion.matches, sprinkle })
    const flights = agents.map((agent, i) => flightOf(agent, i, agents.length, sourceTime))
    const poses = swarmPoses(flights, ms, motion.matches)
    const tags: { label: HTMLElement; x: number; y: number; r: number }[] = []
    for (const [i, agent] of agents.entries()) {
      if (!actors[i]) {
        const bee = models.bee(agent.isLead)
        world.add(bee.body)
        actors.push({ ...bee, shade: models.blob(world, 0, 0, 0, 1) })
      }
      const { body, wings, shade, eyes } = actors[i]
      body.visible = shade.visible = true
      const flight = flights[i]
      const p = poses[i]
      const size = p.size
      body.position.set(p.x, p.y, p.z)
      if (!clock && !motion.matches && !flight.active) {
        const drift = ms / 1240 + i * 2.1
        const idle = 1 - p.amount
        body.position.x += 0.35 * idle * Math.sin(drift)
        body.position.y += 0.18 * idle * Math.sin(drift * 1.4)
        body.position.z += 0.2 * idle * Math.cos(drift)
      }
      body.scale.setScalar(size)
      body.rotation.set(p.pitch, p.yaw, p.roll, 'YXZ')
      wings[0].rotation.z = -p.flap
      wings[1].rotation.z = p.flap
      if (extras) {
        if (motion.matches) eyes.scale.y = 1
        else extras.bee(agent.id, body, eyes, wings, i, ms, time, angle)
      }
      shade.position.set(body.position.x, -0.055, body.position.z)
      shade.scale.set(size, 1, size)
      if (p.amount > 0.1) {
        for (let j = 0; j < 11; j++) {
          const trail = flightPoint(flight, ms - 140 - 58 * j)
          const weight = 1 - j / 11
          sprinkle(trail.x + (p.x - p.original.x) * weight, trail.y + (p.y - p.original.y) * weight - 0.015 * j,
            trail.z + (p.z - p.original.z) * weight, (0.058 - j * 0.004) * p.amount)
        }
      }
      if (!motion.matches && flight.deliveries.length) {
        const at = flight.deliveries[flight.deliveries.length - 1]
        const u = (ms - at) / 1050
        if (u >= 0 && u < 1) {
          const start = flightPoint(flight, at)
          const s = u * u * (3 - 2 * u)
          sprinkle(start.x * (1 - s) - 0.23 * s, start.y + (1.08 - start.y) * s + 0.53 * Math.sin(u * Math.PI),
            start.z * (1 - s) + s * 1.14, 0.15 * Math.sin(Math.PI * u))
        } else if (u >= 1 && u < 1.53) {
          const v = (u - 1) / 0.53
          for (let j = 0; j < 8; j++) {
            const a = j * tau / 8
            sprinkle(-0.23 + Math.cos(a) * v * 0.6, 1.08 + Math.sin(a) * v * 0.52, 1.14 + v * 0.4, 0.058 * (1 - v))
          }
        }
      }
      // Project the same world pose into keyboard-accessible DOM hit targets.
      const label = labels.children[i] as HTMLElement | undefined
      if (!label) continue
      point.copy(body.position).applyMatrix4(world.matrixWorld).applyMatrix4(camera.matrixWorldInverse)
      const radiusPx = size * height / span * distance / -point.z
      label.style.zIndex = String(Math.round(1000 + point.z * 20))
      point.applyMatrix4(camera.projectionMatrix)
      const px = (1 + point.x) * width / 2
      const py = (1 - point.y) * height / 2
      tags.push({ label, x: px, y: py, r: radiusPx })
      label.style.setProperty('--label-room', `${Math.max(24, Math.min(px, width - px) * 2 - 6)}px`)
      label.style.transform = `translate(${px}px, ${py}px) translate(-50%, -50%)`
      label.style.width = `${Math.max(28, 1.8 * radiusPx)}px`
      label.style.height = `${Math.max(28, 1.58 * radiusPx)}px`
    }
    // Keep a passing name tag from covering another bee's face.
    for (const tag of tags) {
      const y = tag.y + tag.r * 0.79 + 12
      const overlaps = tags.some(other => other !== tag && (
        (Math.abs(other.x - tag.x) < other.r + 33 && Math.abs(other.y - y) < other.r + 14)
        || (other.y > tag.y && Math.abs(other.x - tag.x) < 80 && other.y - tag.y < 27)
      ))
      tag.label.classList.toggle('is-obscured', overlaps || y > height - 12)
    }
    pollen.count = grains
    pollen.instanceMatrix.needsUpdate = true
    renderer.render(scene, camera)
    if (!motion.matches && agents.length && (!clock || clock.playing || extras?.greeting(time))) {
      const interval = compact ? 44 : busy || grains || extras?.greeting(time) ? 22 : 45
      timer = window.setTimeout(refresh, Math.max(0, interval - (performance.now() - time) - 8))
    }
  }
  function refresh() {
    window.clearTimeout(timer)
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(draw)
  }
  const resize = new ResizeObserver(() => {
    width = canvas.clientWidth
    height = canvas.clientHeight
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, compact ? 1.5 : 2))
    renderer.setSize(width, height, false)
    refresh()
  })
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    refresh()
  })
  resize.observe(canvas)
  observer.observe(canvas)
  motion.addEventListener('change', refresh)
  return {
    update(next: GardenFrame) {
      current = next
      refresh()
    },
    greet(id: string) {
      extras?.greet(id)
      refresh()
    },
    tap(spot: GardenObject) {
      extras?.tap(spot)
      refresh()
    },
    rotate(dx: number, dy: number) {
      angle += dx * 0.012
      elevation = clamp(elevation + dy * 0.005, 0.15, 0.85)
      refresh()
    },
    reset() {
      angle = 0
      elevation = 0.34
      refresh()
    },
    destroy() {
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      motion.removeEventListener('change', refresh)
      resize.disconnect()
      observer.disconnect()
      pollen.dispose()
      extras?.destroy()
      models.dispose()
      sun.shadow.dispose()
      renderer.dispose()
    },
  }
}
