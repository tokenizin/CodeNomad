import * as THREE from "three"
import { MAX_ROADS, STAGE_COLUMNS, STAGE_ROWS, WORK_STAGES, WORK_STATES, type Highway, type HighwayBlock, type HighwayLink, type WorkState } from "./highway"
import { createStage, type Eased } from "./scene-stage"

/**
 * The highway in 3D. Work stands on its project's road where it has got to, and drives on when it reaches the next
 * stage. Height and colour both say the state; a strip in front says someone is on it now. Names are HTML on top.
 */
export interface HighwayPoints {
  roads: Map<string, { x: number; y: number }>
  stages: Array<{ x: number; y: number }>
}
interface HighwaySceneOptions {
  onLayout: (points: HighwayPoints) => void
  onHover: (id: string | null, x: number, y: number) => void
  onPick: (id: string) => void
  onLost: () => void
}

const HEIGHT: Record<WorkState, number> = { needsYou: 1.5, stuck: 1.15, risk: 0.85, working: 0.5, quiet: 0.16 }
const COLOR: Record<WorkState, string> = {
  needsYou: "--monitor-needs-you",
  stuck: "--monitor-stuck",
  risk: "--monitor-risk",
  working: "--monitor-working",
  quiet: "--monitor-quiet",
}
const LINK: Record<HighwayLink["kind"], { colour: string; radius: number }> = {
  overwrite: { colour: "--monitor-stuck", radius: 0.07 },
  merge: { colour: "--monitor-risk", radius: 0.07 },
  dependsOn: { colour: "--monitor-quiet", radius: 0.03 },
}
const BLOCK = 0.74
/** Clear space between two stages, and between two roads. */
const STAGE_GAP = 0.8
const ROAD_PITCH = STAGE_ROWS + 1.9
const LENGTH = WORK_STAGES.length * (STAGE_COLUMNS + STAGE_GAP) - STAGE_GAP
const ROAD_WIDTH = STAGE_ROWS + 0.5

const along = (column: number) => column + Math.floor(column / STAGE_COLUMNS) * STAGE_GAP + 0.5
const across = (road: number, row: number) => road * ROAD_PITCH + row - (STAGE_ROWS - 1) / 2

interface Car {
  mesh: THREE.Mesh
  trail: THREE.Mesh
  state: WorkState
  x: Eased
  z: Eased
  height: Eased
}

/** Throws when the browser has no WebGL. */
export function createHighwayScene(host: HTMLElement, options: HighwaySceneOptions) {
  const cars = new Map<string, Car>()
  const roads = new Map<string, THREE.Group>()
  let links: Array<{ mesh: THREE.Mesh; link: HighwayLink }> = []
  let wanted: HighwayLink[] = []
  let lit: (id: string) => boolean = () => true
  let hovered: string | null = null
  let selected: string | undefined
  let first = true

  const stage = createStage<{ id: string }>(host, {
    azimuth: -9,
    elevation: 46,
    padding: () => ({ top: 52, right: 28, bottom: 28, left: Math.min(190, host.clientWidth * 0.22) }),
    bounds: () => {
      const last = Math.max(1, roads.size) - 1
      return [-0.4, LENGTH + 0.4].flatMap((x) => [-ROAD_WIDTH / 2, last * ROAD_PITCH + ROAD_WIDTH / 2].flatMap((z) => [new THREE.Vector3(x, 0, z), new THREE.Vector3(x, HEIGHT.needsYou, z)]))
    },
    step(ease) {
      for (const { mesh, trail, x, z, height } of cars.values()) {
        ease(x, 0.01)
        ease(z, 0.01)
        ease(height, 0.005)
        mesh.position.set(x.now, 0, z.now)
        mesh.scale.y = Math.max(0.01, height.now)
        trail.position.set(x.now, 0.01, z.now + 0.48)
      }
    },
    targets: () => [...cars.values()].map((car) => car.mesh),
    onHover(pick, event) {
      const id = pick?.id ?? null
      if (id !== hovered) {
        hovered = id
        paint()
      }
      stage.canvas.style.cursor = id ? "pointer" : ""
      const rect = stage.canvas.getBoundingClientRect()
      options.onHover(id, (event?.clientX ?? 0) - rect.left, (event?.clientY ?? 0) - rect.top)
    },
    onPick: ({ id }) => options.onPick(id),
    onStill() {
      drawLinks()
      options.onLayout({
        roads: new Map([...roads].map(([project, { position }]) => [project, stage.screen(new THREE.Vector3(-0.4, 0, position.z))])),
        stages: WORK_STAGES.map((_, index) => stage.screen(new THREE.Vector3(along(index * STAGE_COLUMNS) - 0.5, 0, -ROAD_WIDTH / 2))),
      })
    },
    onLost: options.onLost,
  })
  const { scene, colour, faces } = stage

  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0)
  const segment = new THREE.BoxGeometry(STAGE_COLUMNS + 0.3, 0.12, ROAD_WIDTH).translate(0, -0.06, 0)
  const paints = (light: number, white = 0) =>
    Object.fromEntries(
      WORK_STATES.map((state) => [state, faces(colour(COLOR[state]).lerp(new THREE.Color("#ffffff"), white), state === "quiet" ? light * 0.55 : light)]),
    ) as Record<WorkState, THREE.MeshBasicMaterial[]>
  const paintOf = { plain: paints(1), lit: paints(1, 0.45), dim: paints(0.22) }
  // The road gets lighter towards done, so its direction shows without a word.
  const ground = WORK_STAGES.map((_, index) => faces(colour("--sw-surface").lerp(colour("--sw-card"), index / (WORK_STAGES.length - 1))))
  const trailPaint = new THREE.MeshBasicMaterial({ color: colour(COLOR.working) })
  const linkPaint = Object.fromEntries(
    Object.entries(LINK).map(([kind, { colour: name }]) => [kind, new THREE.MeshBasicMaterial({ color: colour(name) })]),
  ) as Record<HighwayLink["kind"], THREE.MeshBasicMaterial>

  function paint() {
    let changed = false
    for (const [id, car] of cars) {
      const material = (id === hovered || id === selected ? paintOf.lit : lit(id) ? paintOf.plain : paintOf.dim)[car.state]
      if (material !== car.mesh.material) changed = true
      car.mesh.material = material
    }
    for (const { mesh, link } of links) {
      const visible = selected ? link.a === selected || link.b === selected : lit(link.a) && lit(link.b)
      if (visible !== mesh.visible) changed = true
      mesh.visible = visible
    }
    if (changed) stage.wake()
  }

  const clearLinks = () => {
    for (const { mesh } of links) {
      scene.remove(mesh)
      mesh.geometry.dispose()
    }
    links = []
  }

  /** Links hang between blocks that stand still, so they are drawn once everything has arrived. */
  function drawLinks() {
    if (links.length > 0 || wanted.length === 0) return
    links = wanted.flatMap((link) => {
      const [a, b] = [cars.get(link.a), cars.get(link.b)]
      if (!a || !b) return []
      const from = new THREE.Vector3(a.x.now, a.height.now, a.z.now)
      const to = new THREE.Vector3(b.x.now, b.height.now, b.z.now)
      const middle = from.clone().lerp(to, 0.5)
      middle.y = Math.max(from.y, to.y) + 0.6 + from.distanceTo(to) * 0.12
      const mesh = new THREE.Mesh(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(from, middle, to), 20, LINK[link.kind].radius, 5), linkPaint[link.kind])
      scene.add(mesh)
      return [{ mesh, link }]
    })
    if (links.length === 0) return
    paint()
    stage.wake()
  }

  const place = (block: HighwayBlock, road: number) => {
    const x = along(block.column)
    const z = across(road, block.row)
    let car = cars.get(block.id)
    if (!car) {
      const mesh = new THREE.Mesh(box)
      mesh.scale.set(BLOCK, 1, BLOCK)
      mesh.userData = { id: block.id }
      const trail = new THREE.Mesh(box, trailPaint)
      trail.scale.set(BLOCK, 0.05, 0.16)
      scene.add(mesh, trail)
      car = { mesh, trail, state: block.state, x: { now: x, to: x }, z: { now: z, to: z }, height: { now: first ? HEIGHT[block.state] : 0, to: 0 } }
      cars.set(block.id, car)
    }
    car.state = block.state
    car.trail.visible = block.running
    car.x.to = x
    car.z.to = z
    car.height.to = HEIGHT[block.state]
  }

  let drawn = ""
  return {
    update(highway: Highway) {
      // Most looks bring nothing new to draw.
      const now = JSON.stringify([highway.roads, highway.links])
      if (now === drawn) return
      drawn = now
      const projects = highway.roads.slice(0, MAX_ROADS).map((road) => road.project)
      for (const [project, group] of [...roads]) {
        if (projects.includes(project)) continue
        scene.remove(group)
        roads.delete(project)
      }
      projects.forEach((project, index) => {
        let group = roads.get(project)
        if (!group) {
          group = new THREE.Group()
          WORK_STAGES.forEach((_, step) => {
            const mesh = new THREE.Mesh(segment, ground[step])
            mesh.position.x = along(step * STAGE_COLUMNS) - 0.5 + STAGE_COLUMNS / 2
            group!.add(mesh)
          })
          scene.add(group)
          roads.set(project, group)
        }
        group.position.z = index * ROAD_PITCH
      })
      const ids = new Set(highway.roads.flatMap((road) => road.blocks.map((block) => block.id)))
      for (const [id, car] of [...cars]) {
        if (ids.has(id)) continue
        scene.remove(car.mesh, car.trail)
        cars.delete(id)
      }
      highway.roads.forEach((road, index) => road.blocks.forEach((block) => place(block, index)))
      first = false
      clearLinks()
      wanted = highway.links
      stage.aim()
      paint()
      stage.wake()
    },
    /** Dims all but some, and marks one with its links. */
    show(match: (id: string) => boolean, id: string | undefined) {
      lit = match
      selected = id
      paint()
    },
    dispose() {
      clearLinks()
      for (const material of [...Object.values(paintOf).flatMap((set) => Object.values(set).flat()), ...ground.flat(), trailPaint, ...Object.values(linkPaint)]) material.dispose()
      for (const geometry of [box, segment]) geometry.dispose()
      stage.dispose()
    },
  }
}
